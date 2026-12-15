/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { buildHistoryFallback } from '../utils/agentTurn';
import React, { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import { Drawer, Button, Tag, Tabs, Input, Message, Select, Spin } from '@arco-design/web-react';
import {
  Peoples,
  Workbench,
  Robot,
  Send,
  Time,
  FolderClose,
  MessageOne,
  Terminal,
  Edit,
  LinkOne,
  User,
  Plus,
  Remind,
} from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { useOrgStore } from '../store/useOrgStore';
import { ipcBridge } from '@/common';
import { ORG_THEME_PALETTE, computeLifecycleStatus } from '../utils/orgTheme';
import { resolveProjectHead } from '../utils/openOrgChat';
import { authorizeOrgWorkspaceFolder, requestDepartmentFolder } from '../utils/orgPathUtils';
import { findTeamInList, flattenTeams } from '../utils/orgCoherence';
import { OrgModelSelector } from './OrgModelSelector';
import { MemberKnowledgePanel, KnowledgeChip } from '@/renderer/components/knowledge';
import { HandbookStatusRow } from '@/renderer/components/memberHandbook';
import { AddAssistantFromCatalogModal } from './AddAssistantFromCatalogModal';
import type {
  OrgProject,
  OrgAgentMember,
  OrgConversation,
  OrgConversationMessage,
  OrgTeamNode,
} from '@/types/organization';

export type OrgNodeType = 'ceo' | 'department' | 'team' | 'project' | 'member';

type OrgInspectorDrawerProps = {
  selectedNodeId: string | null;
  selectedNodeType: OrgNodeType | null;
  visible: boolean;
  onClose: () => void;
  onOpenConversation?: (convId: string) => void;
  onEditDepartment?: (departmentId: string) => void;
  onEditProject?: (project: OrgProject) => void;
  onSetFolder?: (nodeId: string, nodeType: OrgNodeType) => void;
  initialDirective?: string;
  getPopupContainer?: () => HTMLElement;
};

function cleanErrorText(raw: string): string {
  try {
    const jsonStart = raw.indexOf('{');
    const jsonEnd = raw.lastIndexOf('}');
    if (jsonStart !== -1 && jsonEnd > jsonStart) {
      const jsonStr = raw.substring(jsonStart, jsonEnd + 1);
      const parsed = JSON.parse(jsonStr);
      const parts: string[] = [];
      if (parsed.code) parts.push(`[${parsed.code}]`);
      if (parsed.message) parts.push(parsed.message);
      if (parsed.detail) {
        parts.push(String(parsed.detail).split('\n')[0].slice(0, 180));
      }
      if (parts.length > 0) return parts.join(' - ');
    }
  } catch {
    // ignore
  }
  return raw.length > 240 ? `${raw.slice(0, 240)}...` : raw;
}

export const OrgInspectorDrawer: React.FC<OrgInspectorDrawerProps> = ({
  selectedNodeId,
  selectedNodeType,
  visible,
  onClose,
  onOpenConversation: _onOpenConversation,
  onEditDepartment,
  onEditProject,
  onSetFolder,
  initialDirective,
  getPopupContainer,
}) => {
  const {
    hierarchy,
    projects,
    conversations,
    nodeStatuses,
    addOrgConversation,
    updateNodeStatus,
    updateDepartment,
    updateTeamNode,
    updateRootCeo,
    updateAgentModel,
    setSelectedConversationId,
    orgViewMode,
    setOrgViewMode,
    upsertOrgProject,
    openChat,
  } = useOrgStore();
  const [activeTab, setActiveTab] = useState<'conversations' | 'terminal' | 'members'>('conversations');
  const [directiveInput, setDirectiveInput] = useState('');
  const [expandedConvId, setExpandedConvId] = useState<string | null>(null);
  const [isExecuting, setIsExecuting] = useState(false);
  const [executionLogs, setExecutionLogs] = useState<string[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [isKnowledgePanelOpen, setIsKnowledgePanelOpen] = useState(false);
  const [addFromCatalogVisible, setAddFromCatalogVisible] = useState(false);
  const [selectedTeamForCatalog, setSelectedTeamForCatalog] = useState<OrgTeamNode | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const { t } = useTranslation();

  useEffect(() => {
    if (initialDirective && visible) {
      setDirectiveInput(initialDirective);
    }
  }, [initialDirective, visible]);

  useEffect(() => {
    setActiveThreadId(null);
  }, [selectedNodeId]);

  const teamProjectForSelectedTeam = useMemo(() => {
    if (selectedNodeType !== 'team' || !selectedNodeId) return undefined;
    return projects.find((p) => p.teamIds.includes(selectedNodeId))?.id;
  }, [projects, selectedNodeType, selectedNodeId]);

  const nodeConversations = useMemo(() => {
    if (!selectedNodeId) return [];
    return conversations.filter(
      (c) =>
        c.sourceNodeId === selectedNodeId ||
        c.targetNodeId === selectedNodeId ||
        (selectedNodeType === 'ceo' && c.type === 'ceo_directive') ||
        (selectedNodeType === 'project' && c.projectId === selectedNodeId) ||
        (selectedNodeType === 'member' && (c.targetAgentId === selectedNodeId || c.agentId === selectedNodeId))
    );
  }, [conversations, selectedNodeId, selectedNodeType]);

  const activeConversation = useMemo(() => {
    if (activeThreadId) {
      const found = nodeConversations.find((c) => c.id === activeThreadId);
      if (found) return found;
    }
    return nodeConversations[0] || null;
  }, [activeThreadId, nodeConversations]);

  useEffect(() => {
    if (activeTab === 'conversations') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [activeConversation?.messages?.length, isExecuting, activeTab]);

  const handleStartDirectChat = useCallback(
    (agent: { id: string; name: string; title?: string }) => {
      const convId = `conv-direct-${agent.id}-${Date.now()}`;
      addOrgConversation({
        id: convId,
        title: `Direct Chat: ${agent.name}`,
        type: 'agent_direct',
        sourceNodeId: selectedNodeId || 'root-ceo',
        targetNodeId: selectedNodeId || 'root-ceo',
        targetAgentId: agent.id,
        targetAgentName: agent.name,
        timestamp: Date.now(),
        summary: `Direct 1:1 conversation with ${agent.name} (${agent.title || 'Specialist'})`,
        messages: [],
      });
      setSelectedConversationId(convId);
      if (orgViewMode !== 'split') {
        setOrgViewMode('chat');
      }
      onClose();
    },
    [addOrgConversation, onClose, orgViewMode, selectedNodeId, setOrgViewMode, setSelectedConversationId]
  );

  let nodeTitle = 'Executive Node';
  let nodeRole = 'HQ';
  let lastActiveAt: number | null = null;
  let leaderName = '';
  let leaderTitle = '';
  let leaderRole = '';
  let nodeWorkspacePath: string | null = null;
  let specialists: Array<{ id: string; name: string; title?: string }> = [];
  let linkedProjects: Array<{ id: string; name: string; path?: string }> = [];
  let editableDepartmentId: string | null = null;
  let targetAgentMember: import('@/types/organization').OrgAgentMember | null = null;

  if (selectedNodeType === 'ceo' || selectedNodeId === 'root-ceo') {
    nodeTitle = hierarchy.rootCeo.name;
    nodeRole = 'Root Executive HQ';
    lastActiveAt = hierarchy.rootCeo.lastActiveAt;
    leaderName = hierarchy.rootCeo.ceoAgent.name;
    leaderTitle = hierarchy.rootCeo.ceoAgent.title || 'CEO';
    leaderRole = 'Root CEO';
    nodeWorkspacePath = hierarchy.rootCeo.workspacePath ?? null;
    targetAgentMember = hierarchy.rootCeo.ceoAgent;
    if (hierarchy.rootCeo.chiefOfStaffAgent) {
      specialists.push({
        id: hierarchy.rootCeo.chiefOfStaffAgent.id,
        name: hierarchy.rootCeo.chiefOfStaffAgent.name,
        title: hierarchy.rootCeo.chiefOfStaffAgent.title,
      });
    }
  } else if (selectedNodeType === 'department') {
    const dept = hierarchy.departments.find((d) => d.id === selectedNodeId);
    if (dept) {
      editableDepartmentId = dept.id;
      nodeTitle = dept.name;
      nodeRole = 'Department HQ';
      lastActiveAt = dept.lastActiveAt;
      leaderName = dept.departmentCeoAgent.name;
      leaderTitle = dept.departmentCeoAgent.title || 'Department Head';
      leaderRole = 'Department Head';
      nodeWorkspacePath = dept.workspacePath ?? null;
      targetAgentMember = dept.departmentCeoAgent;
      linkedProjects = dept.linkedProjects;
      flattenTeams(dept.teams).forEach((teamNode) => {
        specialists.push({
          id: teamNode.teamLeadAgent.id,
          name: teamNode.teamLeadAgent.name,
          title: `Team Lead (${teamNode.name})`,
        });
        teamNode.specialistMembers.forEach((spec) => {
          specialists.push({
            id: spec.id,
            name: spec.name,
            title: spec.title || `${spec.role} (${teamNode.name})`,
          });
        });
      });
    }
  } else if (selectedNodeType === 'team') {
    for (const d of hierarchy.departments) {
      const teamFound = findTeamInList(d.teams, selectedNodeId);
      const teamNode = teamFound?.team;
      if (teamNode && teamFound) {
        nodeTitle = teamNode.name;
        nodeRole = teamFound.parentTeam
          ? `Sub-Team L${teamFound.depth} (${d.name} › ${teamFound.parentTeam.name})`
          : `Sub-Team L${teamFound.depth} (${d.name})`;
        lastActiveAt = teamNode.lastActiveAt;
        leaderName = teamNode.teamLeadAgent.name;
        leaderTitle = teamNode.teamLeadAgent.title || 'Team Manager';
        leaderRole = 'Team Lead';
        nodeWorkspacePath = teamNode.workspacePath ?? null;
        targetAgentMember = teamNode.teamLeadAgent;
        linkedProjects = projects
          .filter((project) => project.teamIds.includes(teamNode.id))
          .map((project) => ({ id: project.id, name: project.name, path: project.path }));
        if (linkedProjects.length === 0 && teamNode.linkedProjectName) {
          linkedProjects.push({ id: teamNode.linkedProjectId || teamNode.id, name: teamNode.linkedProjectName });
        }
        specialists = [
          ...(teamNode.hrCoordinatorAgent
            ? [
                {
                  id: teamNode.hrCoordinatorAgent.id,
                  name: teamNode.hrCoordinatorAgent.name,
                  title: 'HR & Workload Coordinator',
                },
              ]
            : []),
          ...teamNode.specialistMembers.map((s) => ({ id: s.id, name: s.name, title: s.title || s.role })),
        ];
        break;
      }
    }
  } else if (selectedNodeType === 'project') {
    const proj = projects.find((p) => p.id === selectedNodeId);
    if (proj) {
      nodeTitle = proj.name;
      nodeRole = 'Project';
      nodeWorkspacePath = proj.workspacePath ?? proj.path ?? null;
      linkedProjects = [{ id: proj.id, name: proj.name, path: proj.path || proj.workspacePath || undefined }];

      const parentDept = hierarchy.departments.find((d) => d.id === proj.departmentId);
      const parentTeam = parentDept
        ? flattenTeams(parentDept.teams).find((t) => proj.teamIds?.includes(t.id))
        : undefined;

      if (parentTeam) {
        leaderName = parentTeam.teamLeadAgent.name;
        leaderTitle = parentTeam.teamLeadAgent.title || 'Team Lead';
        leaderRole = `Project Lead (${parentTeam.name})`;
        targetAgentMember = parentTeam.teamLeadAgent;
        specialists = parentTeam.specialistMembers.map((s) => ({ id: s.id, name: s.name, title: s.title || s.role }));
      } else if (parentDept) {
        leaderName = parentDept.departmentCeoAgent.name;
        leaderTitle = parentDept.departmentCeoAgent.title || 'Department Head';
        leaderRole = `Project Lead (${parentDept.name})`;
        targetAgentMember = parentDept.departmentCeoAgent;
      } else {
        leaderName = hierarchy.rootCeo.ceoAgent.name;
        leaderTitle = 'CEO';
        leaderRole = 'Project Overseer';
        targetAgentMember = hierarchy.rootCeo.ceoAgent;
      }
    }
  } else if (selectedNodeType === 'member') {
    let foundMember: OrgAgentMember | null = null;
    let foundTeamName = '';
    let foundWorkspace: string | null = null;

    if (hierarchy.rootCeo.chiefOfStaffAgent?.id === selectedNodeId) {
      foundMember = hierarchy.rootCeo.chiefOfStaffAgent;
      foundTeamName = 'Executive HQ';
      foundWorkspace = hierarchy.rootCeo.workspacePath ?? null;
    } else {
      for (const d of hierarchy.departments) {
        if (d.departmentCeoAgent?.id === selectedNodeId) {
          foundMember = d.departmentCeoAgent;
          foundTeamName = d.name;
          foundWorkspace = d.workspacePath ?? null;
          break;
        }
        for (const t of flattenTeams(d.teams)) {
          if (t.teamLeadAgent?.id === selectedNodeId) {
            foundMember = t.teamLeadAgent;
            foundTeamName = t.name;
            foundWorkspace = t.workspacePath ?? d.workspacePath ?? null;
            break;
          }
          if (t.hrCoordinatorAgent?.id === selectedNodeId) {
            foundMember = t.hrCoordinatorAgent;
            foundTeamName = t.name;
            foundWorkspace = t.workspacePath ?? d.workspacePath ?? null;
            break;
          }
          const spec = t.specialistMembers.find(
            (m) => m.id === selectedNodeId || m.canonicalAgentId === selectedNodeId
          );
          if (spec) {
            foundMember = spec;
            foundTeamName = t.name;
            foundWorkspace = spec.workspacePath ?? t.workspacePath ?? d.workspacePath ?? null;
            break;
          }
        }
        if (foundMember) break;
      }
    }

    if (foundMember) {
      nodeTitle = foundMember.name;
      nodeRole = foundMember.title || foundMember.role || 'Specialist';
      lastActiveAt = foundMember.lastActiveAt;
      leaderName = foundMember.name;
      leaderTitle = foundMember.title || foundMember.role || 'Specialist';
      leaderRole = foundTeamName ? `${foundMember.role} (${foundTeamName})` : foundMember.role || 'Specialist';
      nodeWorkspacePath = foundWorkspace;
      targetAgentMember = foundMember;
    }
  }

  const currentStatus = selectedNodeId ? nodeStatuses[selectedNodeId] || 'idle' : 'idle';
  const effectiveStatus = computeLifecycleStatus(lastActiveAt, currentStatus);
  const theme = ORG_THEME_PALETTE[effectiveStatus];

  const handleChangeFolder = async () => {
    if (!selectedNodeId || !selectedNodeType) return;
    try {
      const paths = await window.electronAPI.selectDirectory({ defaultPath: nodeWorkspacePath || undefined });
      const chosenPath = paths?.[0];
      if (!chosenPath) return;

      if (selectedNodeType === 'ceo' || selectedNodeId === 'root-ceo') {
        const res = await ipcBridge.org.pickMasterRoot();
        if (res.cancelled) return;
        if (!res.success) {
          Message.error(res.error || 'Failed to set master folder: access denied or invalid directory');
          return;
        }
        const verifiedPath = res.masterRoot;
        if (verifiedPath) {
          updateRootCeo({ workspacePath: verifiedPath });
          Message.success(`Master organization workspace folder set to: ${verifiedPath}`);
        }
        return;
      }

      let resolvedChosenPath = chosenPath;
      if (selectedNodeType !== 'department') {
        const check = await authorizeOrgWorkspaceFolder(chosenPath);
        if (!check.valid) {
          Message.error(check.error || 'Invalid workspace folder');
          return;
        }
        resolvedChosenPath = check.resolvedPath || chosenPath;
      }

      if (selectedNodeType === 'department') {
        const dept = hierarchy.departments.find((d) => d.id === selectedNodeId);
        if (dept) {
          const result = await requestDepartmentFolder(chosenPath);
          if (result.success === false) {
            if (result.error) Message.error(result.error);
            return;
          }
          await updateDepartment(dept.id, { workspacePath: result.folder });
          Message.success(`Department workspace folder set to: ${chosenPath}`);
        }
      } else if (selectedNodeType === 'team') {
        for (const d of hierarchy.departments) {
          const teamNode = findTeamInList(d.teams, selectedNodeId)?.team;
          if (teamNode) {
            // eslint-disable-next-line no-await-in-loop
            await updateTeamNode(teamNode.id, {
              workspacePath: resolvedChosenPath,
              workspacePaths: [resolvedChosenPath],
            });
            Message.success(`Team workspace folder set to: ${resolvedChosenPath}`);
            break;
          }
        }
      } else if (selectedNodeType === 'project') {
        const proj = projects.find((p) => p.id === selectedNodeId);
        if (proj) {
          upsertOrgProject({
            ...proj,
            workspacePath: resolvedChosenPath,
            workspacePaths: [resolvedChosenPath],
            path: resolvedChosenPath,
            context: { ...proj.context, workspacePaths: [resolvedChosenPath] },
          });
          Message.success(`Project workspace folder set to: ${resolvedChosenPath}`);
        }
      }
    } catch (err) {
      console.error('[OrgInspectorDrawer] selectDirectory failed:', err);
    }
  };

  const handleStartNewChat = useCallback(() => {
    if (isExecuting || !selectedNodeId) return;
    const newConvId = `conv-${selectedNodeType}-${selectedNodeId}-${Date.now()}`;
    const newConv: OrgConversation = {
      id: newConvId,
      title: selectedNodeType === 'ceo' ? 'Root CEO Directives' : `${nodeTitle} Thread`,
      projectId: selectedNodeType === 'project' ? selectedNodeId : teamProjectForSelectedTeam,
      teamId: selectedNodeType === 'team' ? selectedNodeId : undefined,
      type:
        selectedNodeType === 'ceo'
          ? 'ceo_directive'
          : selectedNodeType === 'department'
            ? 'dept_handoff'
            : selectedNodeType === 'member'
              ? 'agent_direct'
              : 'team_execution',
      sourceNodeId: selectedNodeId,
      targetNodeId: selectedNodeId || 'root-ceo',
      targetAgentId: selectedNodeType === 'member' ? selectedNodeId : undefined,
      targetAgentName: leaderName,
      timestamp: Date.now(),
      messages: [],
    };
    addOrgConversation(newConv);
    setActiveThreadId(newConvId);
    setActiveTab('conversations');
  }, [
    addOrgConversation,
    isExecuting,
    leaderName,
    nodeTitle,
    selectedNodeId,
    selectedNodeType,
    teamProjectForSelectedTeam,
  ]);

  const handleDispatchDirective = async () => {
    if (!directiveInput.trim()) return;
    const prompt = directiveInput.trim();
    if (prompt === '/clear' || prompt === '/new') {
      setDirectiveInput('');
      handleStartNewChat();
      return;
    }
    setDirectiveInput('');
    setIsExecuting(true);
    setExecutionLogs((prev) => [`[${new Date().toLocaleTimeString()}] Directive initiated: "${prompt}"`, ...prev]);
    updateNodeStatus(selectedNodeId, 'working');

    try {
      const targetProj = selectedNodeType === 'project' ? projects.find((p) => p.id === selectedNodeId) : undefined;
      const targetDeptId =
        selectedNodeType === 'department'
          ? selectedNodeId
          : selectedNodeType === 'project'
            ? targetProj?.departmentId
            : undefined;
      const targetTeamId =
        selectedNodeType === 'team'
          ? selectedNodeId
          : selectedNodeType === 'project'
            ? targetProj?.teamIds?.[0]
            : undefined;
      const targetProjectId = selectedNodeType === 'project' ? selectedNodeId : teamProjectForSelectedTeam;

      const existingMessages = activeConversation?.messages ?? [];
      const targetConvId = activeConversation?.id ?? `conv-${selectedNodeType}-${selectedNodeId}-${Date.now()}`;

      const userMessage: OrgConversationMessage = {
        id: `msg-${Date.now()}-u`,
        sender: 'You',
        role: 'user',
        content: prompt,
        timestamp: Date.now(),
      };

      const baseConv: OrgConversation = activeConversation ?? {
        id: targetConvId,
        title:
          activeConversation?.title ?? (selectedNodeType === 'ceo' ? 'Root CEO Directives' : `${nodeTitle} Thread`),
        projectId: targetProjectId,
        teamId: targetTeamId,
        type:
          selectedNodeType === 'ceo'
            ? 'ceo_directive'
            : selectedNodeType === 'department'
              ? 'dept_handoff'
              : selectedNodeType === 'member'
                ? 'agent_direct'
                : 'team_execution',
        sourceNodeId: selectedNodeId,
        targetNodeId: selectedNodeId || 'root-ceo',
        targetAgentName: leaderName,
        timestamp: Date.now(),
        messages: [],
      };

      const interimConv: OrgConversation = {
        ...baseConv,
        timestamp: Date.now(),
        messages: [...existingMessages, userMessage],
      };
      addOrgConversation(interimConv);
      setActiveThreadId(targetConvId);

      const agent = targetProj ? resolveProjectHead(targetProj, hierarchy) : targetAgentMember;
      if (!agent) throw new Error('No agent is configured for this conversation.');
      const targetType =
        selectedNodeType === 'ceo'
          ? 'ceo'
          : selectedNodeType === 'department'
            ? 'department_head'
            : selectedNodeType === 'project'
              ? 'project_head'
              : selectedNodeType === 'team'
                ? 'team_lead'
                : 'member';
      const runResult = await ipcBridge.org.runDirective({
        fromNodeId: selectedNodeId || 'root-ceo',
        toNodeId: agent.id,
        directive: prompt,
        depth: 0,
        projectId: targetProjectId,
        departmentId: targetDeptId,
        teamId: targetTeamId,
        targetType: targetType as never,
        targetId: agent.id,
        backendConversationId:
          activeConversation?.targetAgentId === agent.id ? activeConversation?.backendConversationId : undefined,
        historyFallback:
          buildHistoryFallback([...existingMessages, userMessage], agent.name, userMessage.id) || undefined,
        idempotencyKey: `inspector-${targetConvId}-${Date.now()}`,
      });
      if (!runResult.success) throw new Error(runResult.summary || 'Directive execution failed.');
      const response = runResult.summary;
      setExecutionLogs((prev) => [
        `[${new Date().toLocaleTimeString()}] ${leaderName || agent.name}: ${response.slice(0, 200)}`,
        ...prev,
      ]);
      const agentMessage: OrgConversationMessage = {
        id: `msg-${Date.now()}-a`,
        sender: leaderName || 'Assistant',
        role: selectedNodeType === 'ceo' ? 'ceo' : 'lead',
        content: response || 'Directive finished without response output.',
        timestamp: Date.now(),
      };

      const finalConv: OrgConversation = {
        ...interimConv,
        timestamp: Date.now(),
        summary: response || prompt,
        targetAgentId: agent.id,
        targetRole: agent.role,
        backendConversationId: runResult.conversationId ?? activeConversation?.backendConversationId,
        messages: [...existingMessages, userMessage, agentMessage],
      };
      addOrgConversation(finalConv);
    } catch (err) {
      const errorText = err instanceof Error ? err.message : String(err);
      Message.error(`Directive execution halted: ${errorText}`);
      const targetConvId = activeConversation?.id ?? `conv-${selectedNodeType}-${selectedNodeId}-${Date.now()}`;
      const existingMessages = activeConversation?.messages ?? [];
      const userMessage: OrgConversationMessage = {
        id: `msg-${Date.now()}-u`,
        sender: 'You',
        role: 'user',
        content: prompt,
        timestamp: Date.now(),
      };
      const errMessage: OrgConversationMessage = {
        id: `msg-${Date.now()}-err`,
        sender: leaderName || 'System',
        role: 'system_error',
        content: `Inference Error: ${errorText}`,
        timestamp: Date.now(),
      };
      addOrgConversation({
        ...(activeConversation ?? {
          id: targetConvId,
          title: prompt.slice(0, 40),
          projectId: selectedNodeType === 'project' ? selectedNodeId : teamProjectForSelectedTeam,
          type: selectedNodeType === 'ceo' ? 'ceo_directive' : 'team_execution',
          sourceNodeId: selectedNodeId,
          targetNodeId: selectedNodeId || 'root-ceo',
          targetAgentName: leaderName,
        }),
        timestamp: Date.now(),
        messages: [...existingMessages, userMessage, errMessage],
      });
      setActiveThreadId(targetConvId);
    } finally {
      setIsExecuting(false);
      updateNodeStatus(selectedNodeId, 'recently_finished');
      setTimeout(() => updateNodeStatus(selectedNodeId, 'idle'), 4000);
      // Persist lastActiveAt so computeLifecycleStatus reflects recent use
      const now = Date.now();
      if (selectedNodeType === 'department' && selectedNodeId) {
        void updateDepartment(selectedNodeId, { lastActiveAt: now });
      } else if (selectedNodeType === 'team' && selectedNodeId) {
        void updateTeamNode(selectedNodeId, { lastActiveAt: now });
      }
    }
  };

  return (
    <>
      <Drawer
        title={
          <div className='flex flex-col gap-4px w-full min-w-0 pr-8px select-none overflow-hidden'>
            <div className='flex items-center justify-between gap-8px min-w-0 w-full'>
              <div className='flex items-center gap-6px min-w-0 flex-1 overflow-hidden'>
                <span className='size-22px rounded-6px bg-primary-light-1 text-primary flex items-center justify-center shrink-0'>
                  {selectedNodeType === 'ceo' ? (
                    <Peoples size={13} theme='outline' fill='currentColor' />
                  ) : selectedNodeType === 'department' ? (
                    <Workbench size={13} theme='outline' fill='currentColor' />
                  ) : selectedNodeType === 'project' ? (
                    <FolderClose size={13} theme='outline' fill='currentColor' />
                  ) : (
                    <User size={13} theme='outline' fill='currentColor' />
                  )}
                </span>
                <span className='font-bold text-sm text-t-primary truncate min-w-0' title={nodeTitle}>
                  {nodeTitle}
                </span>
                <Tag
                  size='small'
                  color='arcoblue'
                  className='text-xs font-medium px-5px py-0.5px rounded-full shrink-0'
                >
                  {nodeRole}
                </Tag>
              </div>
              <Tag
                size='small'
                style={{
                  borderColor: theme.borderColor,
                  color: theme.textColor,
                  backgroundColor: theme.backgroundColor,
                }}
                className='text-xs font-medium px-5px py-0.5px rounded-full shrink-0'
              >
                {theme.badgeText}
              </Tag>
            </div>
            <div className='flex items-center justify-between gap-6px min-w-0 text-xs font-mono text-t-secondary'>
              <div className='flex items-center gap-6px min-w-0 flex-1 overflow-hidden'>
                <span aria-hidden='true'>
                  <MessageOne size={12} />
                </span>
                <span className='truncate' title={`Chatting with: ${leaderRole} (${leaderName})`}>
                  {leaderRole}: <span className='text-t-primary font-medium'>{leaderName}</span>
                </span>
                {nodeWorkspacePath ? (
                  <div
                    className='flex items-center gap-3px text-t-primary px-5px py-0.5px rounded bg-warning/10 border border-warning/20 shrink-0 max-w-160px'
                    title={nodeWorkspacePath}
                  >
                    <FolderClose size={10} theme='outline' className='text-warning shrink-0' />
                    <span className='truncate'>{nodeWorkspacePath}</span>
                  </div>
                ) : null}
              </div>
              <div className='flex items-center gap-2px shrink-0'>
                {onSetFolder && (
                  <Button
                    size='mini'
                    type='text'
                    icon={<LinkOne size={11} />}
                    onClick={handleChangeFolder}
                    disabled={!selectedNodeId}
                    className='!px-4px !text-xs'
                    title='Change Folder'
                  />
                )}
                {selectedNodeType === 'department' && editableDepartmentId && (
                  <Button
                    size='mini'
                    type='text'
                    icon={<Edit size={11} />}
                    onClick={() => onEditDepartment?.(editableDepartmentId)}
                    className='!px-4px !text-xs'
                    title='Quick Edit'
                  />
                )}
              </div>
            </div>
          </div>
        }
        visible={visible && Boolean(selectedNodeId)}
        onCancel={onClose}
        width={480}
        zIndex={100}
        getPopupContainer={getPopupContainer}
        className='org-inspector-drawer'
        wrapClassName='org-inspector-drawer-wrapper'
        headerStyle={{ height: 'auto', minHeight: '52px', padding: '10px 16px', overflow: 'hidden' }}
        bodyStyle={{ padding: '12px 16px', overflowX: 'hidden' }}
        footer={
          <div className='flex flex-col gap-6px w-full min-w-0'>
            {targetAgentMember && (
              <div className='flex items-center justify-between px-2px'>
                <span className='text-xs text-t-tertiary'>AI Model for Directives:</span>
                <OrgModelSelector
                  currentModel={targetAgentMember.model}
                  onSelectModel={(newModel) => {
                    updateAgentModel(targetAgentMember.id, newModel);
                    Message.success(
                      `Model updated to ${newModel.modelName || newModel.modelId} for ${targetAgentMember.name}`
                    );
                  }}
                />
              </div>
            )}
            <div className='flex items-center gap-8px w-full min-w-0'>
              <Button
                type='secondary'
                icon={<Plus size={13} />}
                onClick={handleStartNewChat}
                disabled={isExecuting}
                title={t('team.organization.newChat', { defaultValue: 'New chat' })}
                aria-label={t('team.organization.newChat', { defaultValue: 'New chat' })}
                className='shrink-0 !rounded-8px !px-10px'
              >
                {t('team.organization.newChat', { defaultValue: 'New chat' })}
              </Button>
              <Input
                value={directiveInput}
                onChange={setDirectiveInput}
                onPressEnter={() => void handleDispatchDirective()}
                placeholder={
                  selectedNodeType === 'ceo'
                    ? "Ask Root CEO, plan structure, or type 'Create department Engineering'..."
                    : selectedNodeType === 'project'
                      ? `Dispatch directive to ${nodeTitle} team...`
                      : selectedNodeType === 'member'
                        ? `Message ${leaderName}...`
                        : `Dispatch directive to ${leaderName}...`
                }
                disabled={isExecuting}
                className='flex-1 min-w-0 !rounded-8px text-xs'
              />
              <Button
                type='primary'
                loading={isExecuting}
                icon={<Send size={13} />}
                onClick={() => void handleDispatchDirective()}
                className='shrink-0 !rounded-8px !px-14px'
              >
                Send
              </Button>
            </div>
          </div>
        }
      >
        <div className='flex flex-col gap-12px min-w-0 pr-2px pb-16px'>
          <div className='p-12px rounded-10px bg-fill-2 border border-[var(--color-border-2)] flex flex-col gap-8px'>
            <div className='flex items-center justify-between'>
              <div className='flex items-center gap-10px min-w-0'>
                <span className='size-32px rounded-full bg-primary-light-2 text-primary flex items-center justify-center font-bold text-sm shrink-0'>
                  <Workbench size={16} theme='outline' />
                </span>
                <div className='flex flex-col min-w-0'>
                  <span className='text-sm font-bold text-t-primary truncate'>{leaderName}</span>
                  <span className='text-xs text-t-secondary truncate'>{leaderTitle}</span>
                </div>
              </div>
              <div className='flex items-center gap-4px text-xs font-mono text-t-tertiary shrink-0'>
                <Time size={12} theme='outline' />
                <span>
                  {lastActiveAt
                    ? new Date(lastActiveAt).toLocaleDateString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : 'Dormant (7d+)'}
                </span>
              </div>
            </div>
            {targetAgentMember && (
              <div className='flex items-center justify-between pt-6px border-t border-[var(--color-border-2)]/60'>
                <span className='text-xs text-t-tertiary font-medium'>Assigned AI Model:</span>
                <OrgModelSelector
                  currentModel={targetAgentMember.model}
                  onSelectModel={(newModel) => {
                    updateAgentModel(targetAgentMember.id, newModel);
                    Message.success(
                      `Model updated to ${newModel.modelName || newModel.modelId} for ${targetAgentMember.name}`
                    );
                  }}
                />
              </div>
            )}
            {((selectedNodeType === 'project' && selectedNodeId) || targetAgentMember) && (
              <div className='flex items-center justify-between pt-6px border-t border-[var(--color-border-2)]/60'>
                <span className='text-xs text-t-tertiary font-medium'>Knowledge:</span>
                <div className='flex items-center gap-6px'>
                  <KnowledgeChip
                    memberKey={
                      selectedNodeType === 'project' && selectedNodeId
                        ? `project:${selectedNodeId}`
                        : `org:${targetAgentMember!.id}`
                    }
                    memberName={selectedNodeType === 'project' ? nodeTitle : targetAgentMember!.name}
                    onClick={() => setIsKnowledgePanelOpen(true)}
                    showWhenEmpty
                  />
                </div>
              </div>
            )}
            {targetAgentMember && (
              <div className='pt-6px border-t border-[var(--color-border-2)]/60'>
                <HandbookStatusRow
                  memberKey={`org:${targetAgentMember.id}`}
                  memberName={targetAgentMember.name}
                  role={targetAgentMember.role}
                  model={targetAgentMember.model?.modelId}
                />
              </div>
            )}
          </div>

          <Button
            type='outline'
            size='small'
            icon={<MessageOne size={13} theme='outline' />}
            onClick={() => {
              if (activeConversation) {
                setSelectedConversationId(activeConversation.id);
                if (orgViewMode !== 'split') setOrgViewMode('chat');
                onClose();
              } else if (selectedNodeType === 'project') {
                openChat({ type: 'project_head', id: selectedNodeId });
                onClose();
                return;
              } else if (selectedNodeType === 'team') {
                const newConvId = `conv-team-${selectedNodeId}-${Date.now()}`;
                addOrgConversation({
                  id: newConvId,
                  title: `${nodeTitle} - Chat`,
                  type: 'team_execution',
                  sourceNodeId: selectedNodeId,
                  targetNodeId: selectedNodeId,
                  teamId: selectedNodeId,
                  timestamp: Date.now(),
                  summary: '',
                  messages: [],
                });
                setSelectedConversationId(newConvId);
                if (orgViewMode !== 'split') setOrgViewMode('chat');
                onClose();
                return;
              } else if (selectedNodeType === 'department' && selectedNodeId) {
                openChat({ type: 'department_head', id: selectedNodeId });
                onClose();
                return;
              } else if (targetAgentMember) {
                handleStartDirectChat(targetAgentMember);
              } else {
                handleStartDirectChat({ id: selectedNodeId, name: leaderName, title: leaderTitle });
              }
            }}
            className='w-full !rounded-8px !text-xs !py-6px !font-medium'
          >
            Open in Full Chat with {leaderName || nodeTitle}
          </Button>

          {linkedProjects.length > 0 && (
            <div className='flex flex-col gap-6px'>
              <span className='text-xs font-semibold uppercase tracking-wider text-t-tertiary'>
                Operating Projects ({linkedProjects.length})
              </span>
              <div className='flex items-center gap-6px flex-wrap'>
                {linkedProjects.map((p) => {
                  const project = projects.find((item) => item.id === p.id);
                  return (
                    <Button
                      key={p.id}
                      size='mini'
                      className='!h-auto !px-8px !py-3px !rounded-6px !bg-fill-1 !border !border-[var(--color-border-2)] !text-xs !font-mono !text-t-primary'
                      icon={<FolderClose size={12} theme='outline' className='text-warning' />}
                      onClick={() => {
                        if (project) onEditProject?.(project);
                      }}
                      title={p.path || p.name}
                    >
                      <span className='max-w-220px truncate'>{p.name}</span>
                    </Button>
                  );
                })}
              </div>
            </div>
          )}

          <Tabs
            activeTab={activeTab}
            onChange={(key) => setActiveTab(key as 'conversations' | 'terminal' | 'members')}
            type='rounded'
            className='w-full'
          >
            <Tabs.TabPane
              key='conversations'
              title={
                <span className='flex items-center gap-5px text-xs'>
                  <MessageOne size={13} theme='outline' />
                  <span>Chat ({activeConversation?.messages?.length || 0})</span>
                </span>
              }
            >
              <div className='flex flex-col gap-10px mt-8px min-w-0'>
                {/* Thread switcher bar */}
                <div className='flex items-center justify-between gap-6px p-6px px-8px rounded-8px bg-fill-1 border border-[var(--color-border-2)]'>
                  <div className='flex items-center gap-6px flex-1 min-w-0'>
                    <span className='text-xs uppercase tracking-wider text-t-tertiary shrink-0 font-semibold'>
                      Thread:
                    </span>
                    {nodeConversations.length > 1 ? (
                      <Select
                        size='mini'
                        value={activeConversation?.id}
                        onChange={(val) => setActiveThreadId(val)}
                        className='flex-1 min-w-0 !h-24px'
                        bordered={false}
                      >
                        {nodeConversations.map((c) => (
                          <Select.Option key={c.id} value={c.id}>
                            <span className='truncate'>
                              {c.title || 'Untitled'} ({c.messages?.length || 0} msgs)
                            </span>
                          </Select.Option>
                        ))}
                      </Select>
                    ) : (
                      <span className='text-xs font-medium text-t-primary truncate min-w-0'>
                        {activeConversation?.title || 'Active Thread'} ({activeConversation?.messages?.length || 0}{' '}
                        msgs)
                      </span>
                    )}
                  </div>
                  <Button
                    size='mini'
                    type='text'
                    icon={<Plus size={11} />}
                    onClick={handleStartNewChat}
                    disabled={isExecuting}
                    title={t('team.organization.newChat', { defaultValue: 'New chat' })}
                    className='!text-xs !px-6px !h-22px shrink-0 text-primary'
                  >
                    {t('team.organization.newChat', { defaultValue: 'New chat' })}
                  </Button>
                </div>

                {/* Message stream */}
                {!activeConversation?.messages || activeConversation.messages.length === 0 ? (
                  <div className='py-28px text-center flex flex-col items-center gap-6px text-t-tertiary'>
                    <MessageOne size={24} className='opacity-30' />
                    <span className='text-xs font-medium text-t-secondary'>No messages in this thread</span>
                    <span className='text-xs max-w-260px'>
                      Send directives or questions in the chatbar below to converse with {leaderName}.
                    </span>
                  </div>
                ) : (
                  <div className='flex flex-col gap-10px min-w-0'>
                    {activeConversation.messages.map((m) => {
                      const isUser = m.role === 'user' || m.sender === 'You' || m.sender === 'Executive User';
                      const isError =
                        m.role === 'system_error' ||
                        m.content.includes('Inference Error') ||
                        m.content.includes('USER_LLM_PROVIDER_GATEWAY_ERROR');

                      return (
                        <div
                          key={m.id}
                          className={`flex flex-col gap-3px min-w-0 ${isUser ? 'items-end' : 'items-start'}`}
                        >
                          <div className='flex items-center gap-6px text-xs text-t-tertiary px-4px'>
                            {!isUser && <Robot size={11} className='text-primary shrink-0' />}
                            <span className='font-medium'>{isUser ? 'You' : m.sender}</span>
                            <span>•</span>
                            <span className='font-mono'>
                              {new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          </div>

                          <div
                            className={`max-w-[94%] rounded-12px text-xs px-12px py-8px break-words leading-relaxed ${
                              isUser
                                ? 'bg-message-user border border-primary/15 text-t-primary rounded-br-2px'
                                : isError
                                  ? 'bg-danger/10 border border-danger/30 text-danger rounded-bl-2px font-mono text-xs'
                                  : 'bg-fill-2 border border-[var(--color-border-2)] text-t-primary rounded-bl-2px'
                            }`}
                          >
                            {isError ? (
                              <div className='flex flex-col gap-4px'>
                                <div className='flex items-center gap-5px text-danger font-semibold'>
                                  <Remind size={13} className='shrink-0' />
                                  <span>Model Provider Error</span>
                                </div>
                                <div className='whitespace-pre-wrap text-xs leading-normal'>
                                  {cleanErrorText(m.content)}
                                </div>
                              </div>
                            ) : (
                              <div className='whitespace-pre-wrap'>{m.content}</div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {isExecuting && (
                  <div className='flex items-center gap-8px p-10px rounded-10px bg-fill-2 border border-primary/30 text-primary text-xs animate-pulse'>
                    <Spin size={12} />
                    <span className='text-xs font-mono truncate'>
                      {executionLogs[0] || `Executing directive with ${leaderName}...`}
                    </span>
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>
            </Tabs.TabPane>

            <Tabs.TabPane
              key='terminal'
              title={
                <span className='flex items-center gap-5px text-xs'>
                  <Terminal size={13} theme='outline' />
                  <span>Live Logs ({executionLogs.length})</span>
                </span>
              }
            >
              <div className='p-10px rounded-8px bg-2 font-mono text-xs text-primary min-h-160px max-h-260px overflow-y-auto flex flex-col gap-4px border border-b-base mt-8px'>
                {executionLogs.length === 0 ? (
                  <span className='text-t-tertiary italic'>No live telemetry events logged.</span>
                ) : (
                  executionLogs.map((log, idx) => (
                    <div key={idx} className='leading-tight'>
                      {log}
                    </div>
                  ))
                )}
              </div>
            </Tabs.TabPane>

            <Tabs.TabPane
              key='members'
              title={
                <span className='flex items-center gap-5px text-xs'>
                  <Peoples size={13} theme='outline' />
                  <span>Roster ({specialists.length})</span>
                </span>
              }
            >
              <div className='flex flex-col gap-6px mt-8px'>
                {selectedNodeType === 'team' && selectedNodeId && (
                  <div className='flex items-center justify-between mb-4px'>
                    <span className='text-xs text-t-tertiary'>
                      {t('team.organization.teamMembers', { defaultValue: 'Team Members' })}
                    </span>
                    <Button
                      size='small'
                      type='secondary'
                      icon={<Plus size={12} />}
                      onClick={() => {
                        const team = hierarchy.departments
                          .flatMap((d) => flattenTeams(d.teams))
                          .find((t) => t.id === selectedNodeId);
                        if (team) {
                          setSelectedTeamForCatalog(team);
                          setAddFromCatalogVisible(true);
                        }
                      }}
                    >
                      {t('team.organization.addFromCatalog', { defaultValue: 'Add from Catalog' })}
                    </Button>
                  </div>
                )}
                {specialists.map((spec) => (
                  <div
                    key={spec.id}
                    className='p-8px rounded-8px bg-fill-1 border border-[var(--color-border-2)] flex items-center justify-between text-xs hover:bg-fill-2 transition-colors'
                  >
                    <div className='flex items-center gap-8px min-w-0'>
                      <Robot size={14} theme='outline' className='text-primary shrink-0' />
                      <div className='flex flex-col min-w-0'>
                        <span className='font-medium text-t-primary truncate'>{spec.name}</span>
                        <span className='text-xs text-t-tertiary truncate max-w-160px font-mono'>{spec.title}</span>
                      </div>
                    </div>
                    <Button
                      size='mini'
                      type='text'
                      icon={<MessageOne size={12} theme='outline' />}
                      onClick={() => handleStartDirectChat(spec)}
                      className='!rounded-6px !text-xs'
                    >
                      Chat
                    </Button>
                  </div>
                ))}
              </div>
            </Tabs.TabPane>
          </Tabs>
        </div>
      </Drawer>
      {((selectedNodeType === 'project' && selectedNodeId) || targetAgentMember) && (
        <MemberKnowledgePanel
          memberKey={
            selectedNodeType === 'project' && selectedNodeId
              ? `project:${selectedNodeId}`
              : `org:${targetAgentMember!.id}`
          }
          memberName={selectedNodeType === 'project' ? nodeTitle : targetAgentMember!.name}
          visible={isKnowledgePanelOpen}
          hideDocumentKnowledge={selectedNodeType === 'project'}
          onClose={() => setIsKnowledgePanelOpen(false)}
          onSaved={(assignedRepoIds) => {
            if (selectedNodeType === 'project' && selectedNodeId) {
              const proj = projects.find((p) => p.id === selectedNodeId);
              if (proj) {
                upsertOrgProject({
                  ...proj,
                  context: { ...proj.context, repos: assignedRepoIds },
                });
              }
            }
          }}
        />
      )}
      {addFromCatalogVisible && selectedTeamForCatalog && (
        <AddAssistantFromCatalogModal
          visible={addFromCatalogVisible}
          onClose={() => {
            setAddFromCatalogVisible(false);
            setSelectedTeamForCatalog(null);
          }}
          team={selectedTeamForCatalog}
          departmentId={
            hierarchy.departments.find((d) => flattenTeams(d.teams).some((t) => t.id === selectedTeamForCatalog!.id))
              ?.id || ''
          }
          onAdded={() => {
            // Modal handles closing itself
          }}
        />
      )}
    </>
  );
};

export default React.memo(OrgInspectorDrawer);
