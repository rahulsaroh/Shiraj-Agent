/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState, useCallback } from 'react';
import classNames from 'classnames';
import { Tooltip, Modal, Input, Message, Button } from '@arco-design/web-react';
import { useNavigate, useLocation } from 'react-router-dom';
import { ipcBridge } from '@/common';
import { useTranslation } from 'react-i18next';
import type { SiderTooltipProps } from '@renderer/utils/ui/siderTooltip';
import { formatNumber } from '@/renderer/services/i18n/format';
import { getOrgStoreSnapshot, useOrgStore } from '@/renderer/pages/organization/store/useOrgStore';
import {
  fillBlankSplitPane,
  getPinnedPrimaryPane,
  hasBlankSplitPane,
  openSplitPane,
} from '@/renderer/pages/conversation/splitViewStore';
import { computeLifecycleStatus } from '@/renderer/pages/organization/utils/orgTheme';
import { computeOrgStatusPropagation } from '@/renderer/pages/organization/utils/orgStatusPropagation';
import {
  createDepartmentShell,
  createTeamShell,
  findDuplicateNames,
  flattenTeams,
} from '@/renderer/pages/organization/utils/orgCoherence';
import {
  MAX_TEAM_DEPTH,
  type OrgConversation,
  type OrgNodeStatus,
  type OrgProject,
  type OrgDepartmentNode,
  type OrgTeamNode,
  type OrgAgentMember,
} from '@/types/organization';
import OrgProjectModal from '@/renderer/pages/organization/components/OrgProjectModal';
import OrgDepartmentModal from '@/renderer/pages/organization/components/OrgDepartmentModal';
import OrgEntityEditModal from '@/renderer/pages/organization/components/OrgEntityEditModal';
import { chatsWithMember, listDepartmentTeamMembers, teamRoster } from '@/renderer/pages/organization/utils/orgRoster';

import organizationStyles from '@/renderer/pages/organization/components/teamChat/TeamChat.module.css';
import styles from './Sider.module.css';
import SiderCommandCard from './SiderCommandCard';
import SiderNavRow from './SiderNavRow';
import SiderSearchInput from './SiderSearchInput';
import SiderFilterSegment from './SiderFilterSegment';
import SiderBreadcrumb from './SiderBreadcrumb';
import SiderSectionLabel from './SiderSectionLabel';
import SiderDepartmentHeader from './SiderDepartmentHeader';
import SiderSubSectionLabel from './SiderSubSectionLabel';
import SiderTeamRow from './SiderTeamRow';
import SiderProjectRow from './SiderProjectRow';
import SiderMemberRow from './SiderMemberRow';
import SiderChatRow from './SiderChatRow';
import SiderEmptyState from './SiderEmptyState';
import OrgCronJobManager from '@/renderer/pages/organization/components/OrgCronJobManager';
import type { DepartmentRowAction } from './SiderDepartmentHeader';

import {
  NetworkTree,
  SunOne,
  Wallet,
  Checklist,
  Plus,
  Lightning,
  FoldUpOne,
  Voice,
  Home,
  Up,
  Down,
} from '@icon-park/react';
import { navigateOrgHome } from '@/renderer/pages/organization/home/useOrgHomeStore';

const RECENT_CEO_CHAT_COUNT = 2;
const UI_STORAGE_KEY = 'aionui:org-ui';

type OrganizationSiderContentProps = {
  collapsed: boolean;
  siderTooltipProps: SiderTooltipProps;
  onSessionClick?: () => void;
};

export const OrganizationSiderContent: React.FC<OrganizationSiderContentProps> = ({
  collapsed,
  siderTooltipProps,
  onSessionClick,
}) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const {
    hierarchy,
    projects,
    members: storeMembers = [],
    conversations: storedConversations,
    nodeStatuses,
    addOrgConversation,
    addDepartment,
    addSubTeam,
    selectedDepartmentId,
    selectedTeamId,
    selectedProjectId,
    setSelectedDepartment,
    setSelectedTeam,
    setSelectedProject,
    clearOrgSelection,
    orgViewMode,
    setOrgViewMode,
    setCommandCenterTab,
    selectedConversationId,
    setSelectedConversationId,
    workingConversationIds = [],
    openConversationSideBySide,
    deleteOrgConversation,
    renameOrgConversation,
    openChat,
    openTeamChat,
    refreshFromDurableStore,
    reorderDepartments,
    reorderProjects,
    activeFilter: storeActiveFilter,
    setActiveFilter: storeSetActiveFilter,
  } = useOrgStore();

  // A backend chat can arrive as metadata before its messages are loaded.
  // Keep this fallback local so it cannot overwrite stored history.
  const conversations = useMemo(
    () => storedConversations.map((chat) => (Array.isArray(chat.messages) ? chat : { ...chat, messages: [] })),
    [storedConversations]
  );

  const activeFilter = storeActiveFilter || 'all';
  const setActiveFilter = storeSetActiveFilter || (() => {});

  const [deptSubTabs, setDeptSubTabs] = useState<Record<string, 'chats' | 'teams' | 'projects'>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [openingTeamId, setOpeningTeamId] = useState<string | null>(null);
  // Departments collapse by default except the active one; state persists per session (V3).
  const [collapsedDepts, setCollapsedDepts] = useState<Set<string>>(() => {
    const active = new Set<string>();
    for (const d of hierarchy.departments) {
      if (d.id !== selectedDepartmentId) active.add(d.id);
    }
    return active;
  });
  const [expandedTeamIds, setExpandedTeamIds] = useState<Set<string>>(new Set());
  const [expandedProjectIds, setExpandedProjectIds] = useState<Set<string>>(new Set());
  const [expandedMemberIds, setExpandedMemberIds] = useState<Set<string>>(new Set());
  const [expandedDeptChats, setExpandedDeptChats] = useState<Set<string>>(new Set());
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(new Set());
  const [targetDeptIdForTeam, setTargetDeptIdForTeam] = useState<string | null>(null);
  const [targetParentTeamIdForTeam, setTargetParentTeamIdForTeam] = useState<string | null>(null);
  const [newSubTeamName, setNewSubTeamName] = useState('');
  const [repoTeamDeptId, setRepoTeamDeptId] = useState<string | null>(null);
  const [repoUrlInput, setRepoUrlInput] = useState('');
  const [repoTeamNameInput, setRepoTeamNameInput] = useState('');
  const [addingRepoTeam, setAddingRepoTeam] = useState(false);
  const [allMembersVisible, setAllMembersVisible] = useState(false);
  const [showOrgCronJobManager, setShowOrgCronJobManager] = useState(false);
  const [projectModal, setProjectModal] = useState<{
    visible: boolean;
    project: OrgProject | null;
    departmentId?: string;
    teamId?: string;
  }>({ visible: false, project: null });
  const [editingDepartmentId, setEditingDepartmentId] = useState<string | null>(null);
  const [editEntity, setEditEntity] = useState<{
    type: 'department' | 'team' | 'member' | 'project';
    data: OrgDepartmentNode | OrgTeamNode | OrgAgentMember | OrgProject | null;
    context: { departmentId?: string; teamId?: string; projectId?: string };
  } | null>(null);

  const [draggedDeptId, setDraggedDeptId] = useState<string | null>(null);
  const [deptDropIndicator, setDeptDropIndicator] = useState<{ id: string; position: 'top' | 'bottom' } | null>(null);
  const [draggedProjectId, setDraggedProjectId] = useState<string | null>(null);
  const [projectDropIndicator, setProjectDropIndicator] = useState<{ id: string; position: 'top' | 'bottom' } | null>(
    null
  );

  const isHomeActive = location.pathname === '/organization' && orgViewMode === 'home';
  const isCanvasActive = location.pathname === '/organization' && orgViewMode === 'canvas';
  const isAutomationsActive = location.pathname === '/automation';
  const isTodayActive = location.pathname === '/today';
  const isCostsActive = location.pathname === '/costs';
  const isTasksActive = location.pathname === '/tasks';
  const isJarvisActive = location.pathname === '/jarvis';
  const organizationMembers = useMemo(() => {
    const fromTeams = hierarchy.departments.flatMap((department) =>
      flattenTeams(department.teams).flatMap((team) => {
        const roster = [
          team.teamLeadAgent,
          ...(team.hrCoordinatorAgent ? [team.hrCoordinatorAgent] : []),
          ...team.specialistMembers,
        ];
        return roster.map((member) => ({
          member,
          departmentId: department.id,
          teamId: team.id,
          teamName: team.name,
        }));
      })
    );
    const seenIds = new Set(fromTeams.map((entry) => entry.member.id));
    for (const m of storeMembers || []) {
      if (!seenIds.has(m.id)) {
        seenIds.add(m.id);
        const dept = hierarchy.departments.find((d) => d.id === m.departmentId);
        fromTeams.push({
          member: m,
          departmentId: dept?.id || '',
          teamId: m.assignedTeamIds?.[0] || '',
          teamName: dept?.teams[0]?.name || '',
        });
      }
    }
    return fromTeams;
  }, [hierarchy.departments, storeMembers]);

  const toggleDept = (deptId: string) => {
    const dept = hierarchy.departments.find((department) => department.id === deptId);
    const teamIds = new Set(dept ? flattenTeams(dept.teams).map(({ id }) => id) : []);
    const projectIds = new Set(projects.filter((project) => project.departmentId === deptId).map(({ id }) => id));
    const memberScopes = [deptId, ...teamIds];
    setExpandedTeamIds((previous) => new Set([...previous].filter((id) => !teamIds.has(id))));
    setExpandedProjectIds((previous) => new Set([...previous].filter((id) => !projectIds.has(id))));
    setExpandedMemberIds(
      (previous) => new Set([...previous].filter((key) => !memberScopes.some((id) => key.startsWith(`${id}:`))))
    );
    setExpandedDeptChats((previous) => new Set([...previous].filter((id) => id !== deptId)));
    setCollapsedDepts((prev) => {
      const next = new Set(prev);
      if (next.has(deptId)) next.delete(deptId);
      else next.add(deptId);
      return next;
    });
  };

  const toggleProject = (projectId: string) => {
    setExpandedProjectIds((prev) => {
      const next = new Set(prev);
      if (next.has(projectId)) next.delete(projectId);
      else next.add(projectId);
      return next;
    });
  };

  const toggleTeam = (teamId: string) => {
    setExpandedTeamIds((prev) => {
      const next = new Set(prev);
      if (next.has(teamId)) next.delete(teamId);
      else next.add(teamId);
      return next;
    });
  };

  const toggleSection = (sectionKey: string) => {
    setCollapsedSections((prev) => {
      const next = new Set(prev);
      if (next.has(sectionKey)) next.delete(sectionKey);
      else next.add(sectionKey);
      return next;
    });
  };

  // Persist per-department sub-tab and quick-links visibility preferences to localStorage
  const [showQuickLinks, setShowQuickLinks] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem(UI_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.showQuickLinks === 'boolean') {
          return parsed.showQuickLinks;
        }
      }
    } catch {}
    return true;
  });

  useEffect(() => {
    try {
      const raw = localStorage.getItem(UI_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.deptSubTabs === 'object') {
          setDeptSubTabs(parsed.deptSubTabs as Record<string, 'chats' | 'teams' | 'projects'>);
        }
      }
    } catch {}
  }, []);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(UI_STORAGE_KEY);
      const existing = raw ? JSON.parse(raw) : {};
      localStorage.setItem(UI_STORAGE_KEY, JSON.stringify({ ...existing, deptSubTabs, showQuickLinks }));
    } catch {}
  }, [deptSubTabs, showQuickLinks]);

  const setDeptSubTab = (deptId: string, tab: 'chats' | 'teams' | 'projects') => {
    setDeptSubTabs((prev) => ({ ...prev, [deptId]: tab }));
  };

  // CEO Conversations (newest first, filtering empty abandoned chats)
  const ceoConversations = useMemo(() => {
    return conversations
      .filter(
        (c) => c.type === 'ceo_directive' && !c.projectId && (c.messages.length > 0 || c.id === selectedConversationId)
      )
      .toSorted((a, b) => b.timestamp - a.timestamp);
  }, [conversations, selectedConversationId]);
  const [showAllCeoChats, setShowAllCeoChats] = useState(false);

  const collapseAll = () => {
    setCollapsedDepts(new Set(hierarchy.departments.map(({ id }) => id)));
    setExpandedDeptChats(new Set());
    setExpandedTeamIds(new Set());
    setExpandedProjectIds(new Set());
    setExpandedMemberIds(new Set());
    setShowAllCeoChats(false);
  };

  const allAgentMembers = useMemo(() => {
    const membersList: OrgAgentMember[] = [];
    if (hierarchy.rootCeo.ceoAgent) membersList.push(hierarchy.rootCeo.ceoAgent);
    if (hierarchy.rootCeo.chiefOfStaffAgent) membersList.push(hierarchy.rootCeo.chiefOfStaffAgent);
    for (const department of hierarchy.departments) {
      if (department.departmentCeoAgent) membersList.push(department.departmentCeoAgent);
      if (department.pmAgent) membersList.push(department.pmAgent);
      for (const team of flattenTeams(department.teams)) membersList.push(...teamRoster(team));
    }
    const seenIds = new Set(membersList.map((m) => m.id));
    for (const m of storeMembers || []) {
      if (!seenIds.has(m.id)) {
        seenIds.add(m.id);
        membersList.push(m);
      }
    }
    return membersList;
  }, [hierarchy, storeMembers]);

  const handleNewCeoChat = () => {
    onSessionClick?.();
    clearOrgSelection();
    const newConvId = `conv-ceo-${Date.now()}`;
    addOrgConversation({
      id: newConvId,
      title: t('team.organization.newChat', { defaultValue: 'New chat' }),
      type: 'ceo_directive',
      sourceNodeId: 'root-ceo',
      targetNodeId: 'root-ceo',
      targetAgentId: hierarchy.rootCeo.ceoAgent.id,
      targetAgentName: hierarchy.rootCeo.ceoAgent.name,
      targetRole: hierarchy.rootCeo.ceoAgent.role,
      timestamp: Date.now(),
      summary: '',
      messages: [],
    });
    setSelectedConversationId(newConvId);
    setOrgViewMode('chat');
    void navigate('/organization');
  };

  const handleOpenCeoChat = () => {
    onSessionClick?.();
    clearOrgSelection();
    if (ceoConversations.length > 0) {
      setSelectedConversationId(ceoConversations[0].id);
      setOrgViewMode('chat');
      void navigate('/organization');
    } else {
      handleNewCeoChat();
    }
  };

  const handleConfirmAddTeam = () => {
    if (!targetDeptIdForTeam || !newSubTeamName.trim()) return;
    const res = addSubTeam(
      targetDeptIdForTeam,
      createTeamShell(targetDeptIdForTeam, newSubTeamName, undefined, targetParentTeamIdForTeam),
      targetParentTeamIdForTeam
    );
    if (res && res.ok === false) {
      Message.error(res.error);
      return;
    }
    setNewSubTeamName('');
    setTargetDeptIdForTeam(null);
    setTargetParentTeamIdForTeam(null);
    Message.success(t('team.organization.teamSaved', { defaultValue: 'Sub-team saved' }));
  };

  const openProjectModal = (departmentId?: string, teamId?: string, project: OrgProject | null = null) => {
    setProjectModal({ visible: true, project, departmentId, teamId });
  };

  // ---------- Drill-down derived data ----------
  const selectedDepartment = useMemo(
    () => hierarchy.departments.find((d) => d.id === selectedDepartmentId),
    [hierarchy.departments, selectedDepartmentId]
  );

  const allTeams = useMemo(() => hierarchy.departments.flatMap((d) => flattenTeams(d.teams)), [hierarchy.departments]);

  const deptStatus = useCallback(
    (dept: OrgDepartmentNode): OrgNodeStatus =>
      computeLifecycleStatus(dept.lastActiveAt, nodeStatuses[dept.id] || dept.status),
    [nodeStatuses]
  );

  const teamStatus = useCallback(
    (team: OrgTeamNode): OrgNodeStatus =>
      computeLifecycleStatus(team.lastActiveAt, nodeStatuses[team.id] || team.status),
    [nodeStatuses]
  );

  const linkedWorkingContexts = useMemo(() => {
    const runningChats = new Set(workingConversationIds);
    return conversations.flatMap((conv) =>
      runningChats.has(conv.id) && (conv.linkedDepartmentId || conv.linkedProjectId)
        ? [{ departmentId: conv.linkedDepartmentId, projectId: conv.linkedProjectId }]
        : []
    );
  }, [conversations, workingConversationIds]);

  const workingDepartmentIds = useMemo(() => {
    const runningNodes = new Set(
      computeOrgStatusPropagation(hierarchy, projects, nodeStatuses, linkedWorkingContexts).workingNodeIds
    );
    const runningChats = new Set(workingConversationIds);
    for (const { id, departmentId } of conversations) {
      if (departmentId && runningChats.has(id)) runningNodes.add(departmentId);
    }
    return runningNodes;
  }, [hierarchy, projects, nodeStatuses, conversations, workingConversationIds, linkedWorkingContexts]);

  const activeProjects = useMemo(() => {
    const chattedProjectIds = new Set<string>();
    for (const { projectId, messages, backendTeamId, summary } of conversations) {
      // Native chats store their latest sent prompt in the conversation summary.
      if (projectId && (messages.some((message) => message.role === 'user') || (backendTeamId && summary))) {
        chattedProjectIds.add(projectId);
      }
    }
    for (const context of linkedWorkingContexts) {
      if (context.projectId) chattedProjectIds.add(context.projectId);
    }
    return projects.filter((project) => chattedProjectIds.has(project.id));
  }, [conversations, projects, linkedWorkingContexts]);

  // Department-level work (Department Head chats and department Parallel Team Mode)
  // has no projectId, so it must be tracked separately from active projects.
  const activeDepartmentChatIds = useMemo(() => {
    const runningChats = new Set(workingConversationIds);
    const byDepartment = new Map<string, Set<string>>();
    for (const conv of conversations) {
      if (!conv.departmentId || conv.projectId) continue;
      const hasUserPrompt = conv.messages.some((message) => message.role === 'user');
      const hasNativePrompt = Boolean(conv.backendTeamId && conv.summary);
      if (!hasUserPrompt && !hasNativePrompt && !runningChats.has(conv.id)) continue;
      const ids = byDepartment.get(conv.departmentId) ?? new Set<string>();
      ids.add(conv.id);
      byDepartment.set(conv.departmentId, ids);
    }
    for (const context of linkedWorkingContexts) {
      if (context.departmentId && !context.projectId && !byDepartment.has(context.departmentId)) {
        byDepartment.set(context.departmentId, new Set());
      }
    }
    return byDepartment;
  }, [conversations, workingConversationIds, linkedWorkingContexts]);

  const query = searchQuery.trim().toLowerCase();
  const filteredDepartments = useMemo(() => {
    let list = hierarchy.departments;
    if (activeFilter === 'active') {
      return list.filter(
        (dept) =>
          (activeDepartmentChatIds.has(dept.id) && dept.name.toLowerCase().includes(query)) ||
          activeProjects.some(
            (project) =>
              project.departmentId === dept.id &&
              (dept.name.toLowerCase().includes(query) || project.name.toLowerCase().includes(query))
          )
      );
    } else if (activeFilter === 'dormant') {
      list = list.filter((dept) => {
        const dStatus = deptStatus(dept);
        const deptTeams = allTeams.filter((t) => t.departmentId === dept.id);
        const deptProjects = projects.filter((p) => p.departmentId === dept.id);
        return (
          dStatus === 'dormant' ||
          deptTeams.some((t) => teamStatus(t) === 'dormant') ||
          deptProjects.some((p) => p.status === 'dormant')
        );
      });
    } else if (activeFilter === 'shared') {
      list = list.filter((dept) => {
        const deptTeams = allTeams.filter((t) => t.departmentId === dept.id);
        const deptProjects = projects.filter((p) => p.departmentId === dept.id);
        const hasSharedMember = deptTeams.some((t) => t.specialistMembers.some((m) => m.assignedTeamIds.length > 1));
        const hasSharedProject = deptProjects.some((p) => p.teamIds.length > 1);
        return hasSharedMember || hasSharedProject;
      });
    }

    if (!query) return list;
    return list.filter((dept) => {
      if (dept.name.toLowerCase().includes(query)) return true;
      const deptTeams = allTeams.filter((teamItem) => teamItem.departmentId === dept.id);
      if (deptTeams.some((teamItem) => teamItem.name.toLowerCase().includes(query))) return true;
      if (
        deptTeams.some((teamItem) => teamRoster(teamItem).some((member) => member.name.toLowerCase().includes(query)))
      )
        return true;
      const deptProjects = projects.filter((p) => p.departmentId === dept.id);
      return deptProjects.some((p) => p.name.toLowerCase().includes(query));
    });
  }, [
    hierarchy.departments,
    allTeams,
    projects,
    activeProjects,
    activeDepartmentChatIds,
    activeFilter,
    deptStatus,
    teamStatus,
    query,
  ]);

  const teamsInSelectedDept = useMemo(() => {
    if (selectedDepartmentId) {
      const dept = hierarchy.departments.find((d) => d.id === selectedDepartmentId);
      return dept ? flattenTeams(dept.teams) : [];
    }
    return allTeams;
  }, [hierarchy.departments, selectedDepartmentId, allTeams]);

  const selectedTeam = useMemo(
    () => teamsInSelectedDept.find((teamItem) => teamItem.id === selectedTeamId),
    [teamsInSelectedDept, selectedTeamId]
  );

  const projectsForSelection = useMemo(() => {
    if (selectedTeamId) {
      return projects.filter((p) => p.teamIds.includes(selectedTeamId));
    }
    if (selectedDepartmentId) {
      return projects.filter((p) => p.departmentId === selectedDepartmentId);
    }
    return projects;
  }, [projects, selectedTeamId, selectedDepartmentId]);

  const selectedProject = useMemo(
    () => projectsForSelection.find((p) => p.id === selectedProjectId),
    [projectsForSelection, selectedProjectId]
  );

  // Breadcrumb path
  const breadcrumb = useMemo(() => {
    const parts: Array<{ label: string; id: string | null; type: 'dept' | 'team' | 'project' }> = [];
    if (selectedProject) {
      const team = teamsInSelectedDept.find((teamItem) => teamItem.id === selectedProject.teamIds?.[0]);
      const dept = team ? hierarchy.departments.find((d) => d.id === team.departmentId) : selectedDepartment;
      if (dept) parts.push({ label: dept.name, id: dept.id, type: 'dept' });
      if (team) parts.push({ label: team.name, id: team.id, type: 'team' });
      parts.push({ label: selectedProject.name, id: selectedProject.id, type: 'project' });
    } else if (selectedTeam) {
      const dept = hierarchy.departments.find((d) => d.id === selectedTeam.departmentId);
      if (dept) parts.push({ label: dept.name, id: dept.id, type: 'dept' });
      parts.push({ label: selectedTeam.name, id: selectedTeam.id, type: 'team' });
    } else if (selectedDepartment) {
      parts.push({ label: selectedDepartment.name, id: selectedDepartment.id, type: 'dept' });
    }
    return parts;
  }, [selectedProject, selectedTeam, selectedDepartment, teamsInSelectedDept, hierarchy.departments]);

  const formatChatTime = (timestamp: number): string => {
    const now = Date.now();
    const elapsed = now - timestamp;
    if (elapsed < 60 * 1000) return 'Just now';
    if (elapsed < 60 * 60 * 1000) return `${Math.floor(elapsed / 60000)}m ago`;
    if (elapsed < 24 * 60 * 60 * 1000) return `${Math.floor(elapsed / 3600000)}h ago`;
    return `${Math.floor(elapsed / 86400000)}d ago`;
  };

  const handleSelectDept = (deptId: string) => {
    setSelectedDepartment(deptId);
    setSelectedTeam(null);
    setSelectedProject(null);
  };

  const handleOpenDepartmentChat = (deptId: string, createNew?: boolean) => {
    if (hasBlankSplitPane()) {
      const prevId = selectedConversationId;
      openChat(
        createNew ? { type: 'department_head', id: deptId, createNew: true } : { type: 'department_head', id: deptId }
      );
      const snap = getOrgStoreSnapshot();
      const newId = snap.selectedConversationId;
      if (newId) {
        const newChat = snap.conversations.find((c) => c.id === newId);
        fillBlankSplitPane({ scope: 'organization', conversationId: newId, name: newChat?.title });
        if (!getPinnedPrimaryPane() && prevId && prevId !== newId) {
          setSelectedConversationId(prevId);
        }
      }
      onSessionClick?.();
      return;
    }
    setSelectedDepartment(deptId);
    setSelectedTeam(null);
    setSelectedProject(null);
    openChat(
      createNew ? { type: 'department_head', id: deptId, createNew: true } : { type: 'department_head', id: deptId }
    );
    onSessionClick?.();
    void navigate('/organization');
  };

  const handleOpenProjectChat = (projectId: string) => {
    if (hasBlankSplitPane()) {
      const prevId = selectedConversationId;
      openChat({ type: 'project_head', id: projectId });
      const snap = getOrgStoreSnapshot();
      const newId = snap.selectedConversationId;
      if (newId) {
        const newChat = snap.conversations.find((c) => c.id === newId);
        fillBlankSplitPane({ scope: 'organization', conversationId: newId, name: newChat?.title });
        if (!getPinnedPrimaryPane() && prevId && prevId !== newId) {
          setSelectedConversationId(prevId);
        }
      }
      onSessionClick?.();
      return;
    }
    setSelectedProject(projectId);
    openChat({ type: 'project_head', id: projectId });
    onSessionClick?.();
    void navigate('/organization');
  };

  const handleOpenMemberChat = (memberId: string) => {
    if (hasBlankSplitPane()) {
      const prevId = selectedConversationId;
      openChat({ type: 'member', id: memberId, createNew: true });
      const snap = getOrgStoreSnapshot();
      const newId = snap.selectedConversationId;
      if (newId) {
        const newChat = snap.conversations.find((c) => c.id === newId);
        fillBlankSplitPane({ scope: 'organization', conversationId: newId, name: newChat?.title });
        if (!getPinnedPrimaryPane() && prevId && prevId !== newId) {
          setSelectedConversationId(prevId);
        }
      }
      onSessionClick?.();
      return;
    }
    openChat({ type: 'member', id: memberId, createNew: true });
    onSessionClick?.();
    void navigate('/organization');
  };

  const handleSelectConversation = (conversationId: string) => {
    const chat = conversations.find((item) => item.id === conversationId);
    if (hasBlankSplitPane()) {
      const isActivePrimary = selectedConversationId === conversationId && !getPinnedPrimaryPane();
      if (!isActivePrimary) {
        fillBlankSplitPane({
          scope: 'organization',
          conversationId,
          name: chat?.title,
        });
      }
      onSessionClick?.();
      return;
    }
    if (chat) {
      setSelectedTeam(chat.teamId || null);
      setSelectedProject(chat.projectId || null);
      if (chat.departmentId) setSelectedDepartment(chat.departmentId);
    }
    setSelectedConversationId(conversationId);
    setOrgViewMode('chat');
    onSessionClick?.();
    void navigate('/organization');
  };

  const getChatRowProps = (conv: OrgConversation) => ({
    isWorking: workingConversationIds.includes(conv.id),
    onOpenSideBySide: openConversationSideBySide
      ? () => {
          if (hasBlankSplitPane() || getPinnedPrimaryPane()) {
            openSplitPane({
              scope: 'organization',
              conversationId: conv.id,
              name: conv.title,
            });
            onSessionClick?.();
            return;
          }
          openConversationSideBySide(conv.id);
          onSessionClick?.();
          void navigate('/organization');
        }
      : undefined,
    onDelete: deleteOrgConversation ? () => deleteOrgConversation(conv.id) : undefined,
    onRename: renameOrgConversation ? (title: string) => renameOrgConversation(conv.id, title) : undefined,
  });

  const toggleMemberCollapse = (key: string) => {
    setExpandedMemberIds((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const renderMemberThread = (
    member: OrgAgentMember,
    memberChats: OrgConversation[],
    scopeId = member.departmentId ?? 'org'
  ) => {
    const memberKey = `${scopeId}:${member.id}`;
    const isCollapsed = !expandedMemberIds.has(memberKey);
    return (
      <div key={memberKey} className='flex flex-col'>
        <SiderMemberRow
          member={member}
          isSelected={memberChats.some((chat) => chat.id === selectedConversationId)}
          hasChats={memberChats.length > 0}
          isCollapsed={isCollapsed}
          onToggleCollapse={() => toggleMemberCollapse(memberKey)}
          onEditMember={() =>
            setEditEntity({
              type: 'member',
              data: member,
              context: { departmentId: selectedDepartmentId || undefined },
            })
          }
          onNewChat={scopeId === (member.departmentId ?? 'org') ? () => handleOpenMemberChat(member.id) : undefined}
        />
        {!isCollapsed && (
          <div className='flex flex-col gap-0.5px pl-16px pr-4px py-1px border-l border-[var(--color-border-2)]/20 ml-10px'>
            {memberChats.length > 0 ? (
              memberChats.map((conv) => {
                const projectName = conv.projectId
                  ? projects.find((item) => item.id === conv.projectId)?.name
                  : undefined;
                return (
                  <SiderChatRow
                    key={conv.id}
                    conversation={conv}
                    isSelected={selectedConversationId === conv.id}
                    badge={projectName}
                    relativeTime={formatChatTime(conv.timestamp)}
                    onSelect={() => handleSelectConversation(conv.id)}
                    {...getChatRowProps(conv)}
                  />
                );
              })
            ) : (
              <div className='px-6px py-2px text-xs text-t-tertiary italic'>
                {t('team.organization.noChatsYet', { defaultValue: 'No chats yet' })}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const handleOpenTeamChat = async (teamId: string, createNew = false) => {
    if (openingTeamId) return;
    setOpeningTeamId(teamId);
    onSessionClick?.();
    const fillBlank = hasBlankSplitPane();
    const prevId = selectedConversationId;
    if (!fillBlank) {
      void navigate('/organization');
    }
    try {
      await openTeamChat(teamId, createNew);
      if (fillBlank) {
        const snap = getOrgStoreSnapshot();
        const newId = snap.selectedConversationId;
        if (newId) {
          const newChat = snap.conversations.find((c) => c.id === newId);
          fillBlankSplitPane({ scope: 'organization', conversationId: newId, name: newChat?.title });
          if (!getPinnedPrimaryPane() && prevId && prevId !== newId) {
            setSelectedConversationId(prevId);
          }
        }
      }
    } catch (error) {
      Message.error(String(error));
    } finally {
      setOpeningTeamId(null);
    }
  };

  const handleSelectTeam = (teamId: string) => {
    void handleOpenTeamChat(teamId);
  };
  const handleNewTeamChat = (_deptId: string, team: OrgTeamNode) => {
    void handleOpenTeamChat(team.id, true);
  };

  const handleSelectProject = (projectId: string) => {
    setSelectedProject(projectId);
    const projChats = conversations.filter((c) => c.projectId === projectId);
    if (projChats.length > 0) {
      const latest = projChats[0];
      setSelectedConversationId(latest.id);
    } else {
      setSelectedConversationId(null);
    }
    setOrgViewMode('chat');
    onSessionClick?.();
    void navigate('/organization');
  };

  const handleOpenEntityEdit = (
    type: 'department' | 'team' | 'member' | 'project',
    data: OrgDepartmentNode | OrgTeamNode | OrgAgentMember | OrgProject | null,
    context: { departmentId?: string; teamId?: string }
  ) => {
    setEditEntity({ type, data, context });
  };

  const handleNewChat = (deptId: string, proj: OrgProject) => {
    setSelectedDepartment(deptId);
    setSelectedProject(proj.id);
    const hasConfiguredTeam =
      Boolean(proj.backendTeamId || proj.cliDefaults?.leaderAssistantId || proj.leadAssistantId) ||
      conversations.some((c) => c.projectId === proj.id && Boolean(c.backendTeamId));
    if (!hasConfiguredTeam) {
      // First chat for a new project: open the project view so it asks for the
      // team leader CLI once before creating the backend team.
      setSelectedConversationId(null);
      setOrgViewMode('chat');
      onSessionClick?.();
      void navigate('/organization');
      return;
    }
    const result = openChat({ type: 'project_head', id: proj.id, createNew: true });
    if (result.ok) {
      setOrgViewMode('chat');
      onSessionClick?.();
      void navigate('/organization');
    }
  };

  const handleDeptDragStart = (e: React.DragEvent, deptId: string) => {
    const target = e.target as HTMLElement;
    if (target.closest('button') || target.closest('[role="button"]')) {
      e.preventDefault();
      return;
    }
    setDraggedDeptId(deptId);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', `dept:${deptId}`);
  };

  const handleDeptDragOver = (e: React.DragEvent, deptId: string) => {
    if (!draggedDeptId || draggedDeptId === deptId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const rect = e.currentTarget.getBoundingClientRect();
    const position = e.clientY < rect.top + rect.height / 2 ? 'top' : 'bottom';
    setDeptDropIndicator({ id: deptId, position });
  };

  const handleDeptDragLeave = (e: React.DragEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
      setDeptDropIndicator(null);
    }
  };

  const handleDeptDrop = (e: React.DragEvent, targetDeptId: string) => {
    e.preventDefault();
    if (!draggedDeptId || draggedDeptId === targetDeptId) {
      setDraggedDeptId(null);
      setDeptDropIndicator(null);
      return;
    }
    const fromIndex = hierarchy.departments.findIndex((d) => d.id === draggedDeptId);
    let toIndex = hierarchy.departments.findIndex((d) => d.id === targetDeptId);
    if (fromIndex < 0 || toIndex < 0) return;
    const position = deptDropIndicator?.position ?? 'bottom';
    if (position === 'bottom') {
      toIndex += 1;
    }
    if (fromIndex < toIndex) {
      toIndex -= 1;
    }
    reorderDepartments(fromIndex, toIndex);
    setDraggedDeptId(null);
    setDeptDropIndicator(null);
  };

  const handleDeptDragEnd = () => {
    setDraggedDeptId(null);
    setDeptDropIndicator(null);
  };

  const handleProjectDragStart = (e: React.DragEvent, projId: string) => {
    const target = e.target as HTMLElement;
    if (target.closest('button') || target.closest('[role="button"]')) {
      e.preventDefault();
      return;
    }
    setDraggedProjectId(projId);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', `proj:${projId}`);
  };

  const handleProjectDragOver = (e: React.DragEvent, projId: string) => {
    if (!draggedProjectId || draggedProjectId === projId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const rect = e.currentTarget.getBoundingClientRect();
    const position = e.clientY < rect.top + rect.height / 2 ? 'top' : 'bottom';
    setProjectDropIndicator({ id: projId, position });
  };

  const handleProjectDragLeave = (e: React.DragEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
      setProjectDropIndicator(null);
    }
  };

  const handleProjectDrop = (e: React.DragEvent, targetProjId: string) => {
    e.preventDefault();
    if (!draggedProjectId || draggedProjectId === targetProjId) {
      setDraggedProjectId(null);
      setProjectDropIndicator(null);
      return;
    }
    reorderProjects(draggedProjectId, targetProjId);
    setDraggedProjectId(null);
    setProjectDropIndicator(null);
  };

  const handleProjectDragEnd = () => {
    setDraggedProjectId(null);
    setProjectDropIndicator(null);
  };

  const handleEditSave = () => {
    if (editEntity) {
      Message.success('Saved.');
    }
    setEditEntity(null);
  };

  // ---- Step 1a: ALL hooks must be above the early return ----

  // Filter options with counts (moved above early return to fix Rules-of-Hooks violation)
  const filterOptions = useMemo(() => {
    let dormantCount = 0;
    let sharedCount = 0;

    allTeams.forEach((team) => {
      const status = teamStatus(team);
      if (status === 'dormant') dormantCount++;
      if (team.specialistMembers.some((m) => m.assignedTeamIds.length > 1)) sharedCount++;
    });

    projects.forEach((proj) => {
      if (proj.status === 'dormant') dormantCount++;
      if (proj.teamIds.length > 1) sharedCount++;
    });

    return [
      {
        key: 'all' as const,
        label: t('team.organization.filterAll', { defaultValue: 'All' }),
        count: hierarchy.departments.length,
      },
      {
        key: 'active' as const,
        label: t('team.organization.filterActive', { defaultValue: 'Active' }),
        count: activeProjects.length + activeDepartmentChatIds.size,
      },
      {
        key: 'dormant' as const,
        label: t('team.organization.filterDormant', { defaultValue: 'Dormant' }),
        count: dormantCount,
      },
      {
        key: 'shared' as const,
        label: t('team.organization.filterShared', { defaultValue: 'Shared' }),
        count: sharedCount,
      },
    ];
  }, [hierarchy.departments, allTeams, projects, t, teamStatus, activeProjects.length, activeDepartmentChatIds.size]);

  // Case-insensitive duplicate department names → "Possible duplicate" badge
  const duplicateDeptNames = useMemo(
    () => findDuplicateNames(hierarchy.departments.map((d) => d.name)),
    [hierarchy.departments]
  );

  if (collapsed) {
    return (
      <div className='flex flex-col gap-4px items-center px-4px'>
        <Tooltip {...siderTooltipProps} content={t('conversation.chat.jarvis.mode')} position='right'>
          <SiderNavRow
            icon={<Voice size={16} theme='outline' fill='currentColor' />}
            label=''
            selected={location.pathname === '/jarvis'}
            onClick={() => {
              onSessionClick?.();
              void navigate('/jarvis');
            }}
          />
        </Tooltip>
        <Tooltip
          {...siderTooltipProps}
          content={t('team.organization.talkToRootCeo', { defaultValue: 'Talk to Root CEO' })}
          position='right'
        >
          <SiderCommandCard onNewChat={handleNewCeoChat} onOpenChat={handleOpenCeoChat} />
        </Tooltip>
        <Tooltip
          {...siderTooltipProps}
          content={t('team.organization.canvas', { defaultValue: 'Organization Canvas' })}
          position='right'
        >
          <SiderNavRow
            icon={<NetworkTree size={16} theme='outline' fill='currentColor' />}
            label=''
            selected={isCanvasActive}
            onClick={() => {
              setOrgViewMode('canvas');
              setSelectedConversationId(null);
              clearOrgSelection();
              onSessionClick?.();
              void navigate('/organization');
            }}
          />
        </Tooltip>
        <Tooltip
          {...siderTooltipProps}
          content={t('team.organization.home.title', { defaultValue: 'Home' })}
          position='right'
        >
          <SiderNavRow
            icon={<Home size={16} theme='outline' fill='currentColor' />}
            label=''
            selected={isHomeActive}
            onClick={() => {
              navigateOrgHome({ level: 'home', tab: 'departments' });
              setOrgViewMode('home');
              onSessionClick?.();
              void navigate('/organization');
            }}
          />
        </Tooltip>
        <Tooltip
          {...siderTooltipProps}
          content={t('team.organization.automation', { defaultValue: 'Automation' })}
          position='right'
        >
          <SiderNavRow
            icon={<Lightning size={16} theme='outline' fill='currentColor' />}
            label=''
            selected={isAutomationsActive}
            onClick={() => {
              onSessionClick?.();
              void navigate('/automation');
            }}
          />
        </Tooltip>
        <Tooltip
          {...siderTooltipProps}
          content={t('today.navTitle', { defaultValue: 'Today — Morning Digest' })}
          position='right'
        >
          <SiderNavRow
            icon={<SunOne size={16} theme='outline' fill='currentColor' />}
            label=''
            selected={isTodayActive}
            onClick={() => {
              onSessionClick?.();
              void navigate('/today');
            }}
          />
        </Tooltip>
        <Tooltip
          {...siderTooltipProps}
          content={t('costs.navTitle', { defaultValue: 'Cost Tracking & Budgets' })}
          position='right'
        >
          <SiderNavRow
            icon={<Wallet size={16} theme='outline' fill='currentColor' />}
            label=''
            selected={isCostsActive}
            onClick={() => {
              onSessionClick?.();
              void navigate('/costs');
            }}
          />
        </Tooltip>
        <Tooltip
          {...siderTooltipProps}
          content={t('team.organization.tasks', { defaultValue: 'Tasks' })}
          position='right'
        >
          <SiderNavRow
            icon={<Checklist size={16} theme='outline' fill='currentColor' />}
            label=''
            selected={isTasksActive}
            onClick={() => {
              setCommandCenterTab('tasks');
              setOrgViewMode('command_center');
              clearOrgSelection();
              onSessionClick?.();
              void navigate('/organization');
            }}
          />
        </Tooltip>
      </div>
    );
  }

  return (
    <div className={classNames(organizationStyles.sidebar, 'flex flex-col h-full overflow-hidden')}>
      <div className='flex-1 overflow-y-auto custom-scrollbar'>
        {/* Primary Actions */}
        <div className='px-12px pt-12px mb-12px flex flex-col gap-10px'>
          <div className='flex items-center gap-8px'>
            <div className='flex-1 min-w-0'>
              <SiderCommandCard
                onNewChat={handleNewCeoChat}
                onOpenChat={handleOpenCeoChat}
                selected={orgViewMode === 'chat' && !selectedProjectId && !selectedTeamId && !selectedDepartmentId}
                endAction={
                  <Button
                    size='mini'
                    type='text'
                    className={classNames('!px-6px shrink-0 text-xs', styles.commandCardAction)}
                    onClick={() => setAllMembersVisible(true)}
                    title={`${t('team.allMembers', { defaultValue: 'All members' })} (${organizationMembers.length})`}
                  >
                    <span className='text-t-secondary'>{t('team.allMembers', { defaultValue: 'All members' })}</span>{' '}
                    <span className='tabular-nums text-t-tertiary'>
                      {formatNumber(organizationMembers.length, undefined, { notation: 'compact' })}
                    </span>
                  </Button>
                }
              />
            </div>
            <Tooltip {...siderTooltipProps} content={t('team.organization.newCeoChat')} position='right'>
              <Button
                type='text'
                size='mini'
                aria-label={t('team.organization.newCeoChat')}
                icon={<Plus size={16} theme='outline' fill='currentColor' />}
                onClick={handleNewCeoChat}
                className={classNames('!size-30px !p-0 shrink-0', styles.commandAddBtn)}
              />
            </Tooltip>
          </div>
          {/* Recent CEO chats */}
          {ceoConversations.length > 0 && (
            <div className='flex flex-col gap-6px [&>div]:px-8px [&>div]:py-4px'>
              {(showAllCeoChats ? ceoConversations : ceoConversations.slice(0, RECENT_CEO_CHAT_COUNT)).map((conv) => {
                const isChatSelected = selectedConversationId === conv.id;
                return (
                  <SiderChatRow
                    key={conv.id}
                    conversation={conv}
                    isSelected={isChatSelected}
                    relativeTime={formatChatTime(conv.timestamp)}
                    inlinePreview
                    onSelect={() => {
                      clearOrgSelection();
                      setSelectedConversationId(conv.id);
                      setOrgViewMode('chat');
                      onSessionClick?.();
                      void navigate('/organization');
                    }}
                    {...getChatRowProps(conv)}
                  />
                );
              })}
              {ceoConversations.length > RECENT_CEO_CHAT_COUNT && (
                <Button
                  type='text'
                  size='mini'
                  aria-expanded={showAllCeoChats}
                  onClick={() => setShowAllCeoChats((visible) => !visible)}
                  className={classNames(
                    styles.showAllChats,
                    'text-xs text-t-primary self-start px-4px py-2px bg-transparent border-none cursor-pointer shrink-0 hover:bg-fill-2'
                  )}
                >
                  {showAllCeoChats
                    ? t('team.organization.showLess', { defaultValue: 'Show less' })
                    : t('team.organization.showAll', {
                        defaultValue: 'Show all ({{count}})',
                        count: ceoConversations.length,
                      })}
                </Button>
              )}
            </div>
          )}
          <div className='flex flex-col gap-4px'>
            <div className='flex items-center justify-end'>
              <Button
                type='text'
                size='mini'
                data-testid='sider-org-quick-links-toggle'
                aria-expanded={showQuickLinks}
                aria-controls='org-sider-quick-links-grid'
                onClick={() => setShowQuickLinks((visible) => !visible)}
                className={classNames(
                  styles.quickLinksToggle,
                  '!h-20px !px-6px !py-0 inline-flex items-center gap-4px text-xs text-t-tertiary hover:text-t-primary'
                )}
              >
                <span>
                  {showQuickLinks
                    ? t('team.organization.hideQuickLinks', { defaultValue: 'Hide cards' })
                    : t('team.organization.showQuickLinks', { defaultValue: 'Show cards' })}
                </span>
                {showQuickLinks ? (
                  <Up size={12} theme='outline' fill='currentColor' />
                ) : (
                  <Down size={12} theme='outline' fill='currentColor' />
                )}
              </Button>
            </div>
            {showQuickLinks && (
              <div id='org-sider-quick-links-grid' className='grid grid-cols-4 gap-4px'>
                <Tooltip
                  {...siderTooltipProps}
                  content={t('team.organization.automation', { defaultValue: 'Automation' })}
                  position='top'
                >
                  <Button
                    type='text'
                    size='mini'
                    onClick={() => {
                      onSessionClick?.();
                      void navigate('/automation');
                    }}
                    className={classNames(
                      '!w-full !h-auto !min-h-46px !px-4px !py-8px flex flex-col items-center justify-center gap-5px relative min-w-0',
                      styles.quickLinkPill,
                      isAutomationsActive && styles.quickLinkPillActive
                    )}
                  >
                    <Lightning size={14} theme='outline' fill='currentColor' />
                    <span className='text-xs leading-none truncate w-full text-center'>
                      {t('team.organization.automationShort', { defaultValue: 'Automation' })}
                    </span>
                  </Button>
                </Tooltip>
                <Tooltip
                  {...siderTooltipProps}
                  content={t('team.organization.home.title', { defaultValue: 'Home' })}
                  position='top'
                >
                  <Button
                    type='text'
                    size='mini'
                    data-testid='sider-org-home-btn'
                    onClick={() => {
                      navigateOrgHome({ level: 'home', tab: 'departments' });
                      setOrgViewMode('home');
                      onSessionClick?.();
                      void navigate('/organization');
                    }}
                    className={classNames(
                      '!w-full !h-auto !min-h-46px !px-4px !py-8px flex flex-col items-center justify-center gap-5px relative min-w-0',
                      styles.quickLinkPill,
                      isHomeActive && styles.quickLinkPillActive
                    )}
                  >
                    <Home size={14} theme='outline' fill='currentColor' />
                    <span className='text-xs leading-none truncate w-full text-center'>
                      {t('team.organization.home.title', { defaultValue: 'Home' })}
                    </span>
                  </Button>
                </Tooltip>
                <Tooltip
                  {...siderTooltipProps}
                  content={t('today.navTitle', { defaultValue: 'Today — Morning Digest' })}
                  position='top'
                >
                  <Button
                    type='text'
                    size='mini'
                    onClick={() => {
                      onSessionClick?.();
                      void navigate('/today');
                    }}
                    className={classNames(
                      '!w-full !h-auto !min-h-46px !px-4px !py-8px flex flex-col items-center justify-center gap-5px min-w-0',
                      styles.quickLinkPill,
                      styles.digestAccent,
                      isTodayActive && styles.quickLinkPillActive
                    )}
                  >
                    <SunOne size={14} theme='outline' fill='currentColor' />
                    <span className='text-xs leading-none truncate w-full text-center'>
                      {t('today.shortTitle', { defaultValue: 'Digest' })}
                    </span>
                  </Button>
                </Tooltip>
                <Tooltip
                  {...siderTooltipProps}
                  content={t('costs.navTitle', { defaultValue: 'Costs & Budgets' })}
                  position='top'
                >
                  <Button
                    type='text'
                    size='mini'
                    onClick={() => {
                      onSessionClick?.();
                      void navigate('/costs');
                    }}
                    className={classNames(
                      '!w-full !h-auto !min-h-46px !px-4px !py-8px flex flex-col items-center justify-center gap-5px min-w-0',
                      styles.quickLinkPill,
                      styles.costsAccent,
                      isCostsActive && styles.quickLinkPillActive
                    )}
                  >
                    <Wallet size={14} theme='outline' fill='currentColor' />
                    <span className='text-xs leading-none truncate w-full text-center'>
                      {t('costs.shortTitle', { defaultValue: 'Costs' })}
                    </span>
                  </Button>
                </Tooltip>
                <Tooltip
                  {...siderTooltipProps}
                  content={t('team.organization.canvas', { defaultValue: 'Organization Canvas' })}
                  position='top'
                >
                  <Button
                    type='text'
                    size='mini'
                    aria-label={t('team.organization.canvas', { defaultValue: 'Organization Canvas' })}
                    aria-pressed={isCanvasActive}
                    onClick={() => {
                      setOrgViewMode('canvas');
                      setSelectedConversationId(null);
                      clearOrgSelection();
                      onSessionClick?.();
                      void navigate('/organization');
                    }}
                    className={classNames(
                      '!w-full !h-auto !min-h-46px !px-4px !py-8px flex flex-col items-center justify-center gap-5px min-w-0',
                      styles.quickLinkPill,
                      styles.canvasAccent,
                      isCanvasActive && styles.quickLinkPillActive
                    )}
                  >
                    <NetworkTree size={14} theme='outline' fill='currentColor' />
                    <span className='text-xs leading-none truncate w-full text-center'>
                      {t('team.organization.commandCenter.nav.canvas', { defaultValue: 'Canvas' })}
                    </span>
                  </Button>
                </Tooltip>
                <Tooltip
                  {...siderTooltipProps}
                  content={t('conversation.chat.jarvis.mode', { defaultValue: 'Jarvis' })}
                  position='top'
                >
                  <Button
                    type='text'
                    size='mini'
                    data-testid='sider-org-jarvis-btn'
                    aria-label={t('conversation.chat.jarvis.mode', { defaultValue: 'Jarvis' })}
                    aria-pressed={isJarvisActive}
                    onClick={() => {
                      onSessionClick?.();
                      void navigate('/jarvis');
                    }}
                    className={classNames(
                      '!w-full !h-auto !min-h-46px !px-4px !py-8px flex flex-col items-center justify-center gap-5px min-w-0',
                      styles.quickLinkPill,
                      styles.jarvisAccent,
                      isJarvisActive && styles.quickLinkPillActive
                    )}
                  >
                    <Voice size={14} theme='outline' fill='currentColor' />
                    <span className='text-xs leading-none truncate w-full text-center'>
                      {t('conversation.chat.jarvis.mode', { defaultValue: 'Jarvis' })}
                    </span>
                  </Button>
                </Tooltip>
              </div>
            )}
          </div>
        </div>

        {/* Search and Filters */}
        <div className='px-12px mb-12px flex flex-col gap-10px'>
          <SiderSearchInput value={searchQuery} onChange={setSearchQuery} siderTooltipProps={siderTooltipProps} />
          <SiderFilterSegment
            activeFilter={activeFilter}
            onChange={setActiveFilter}
            options={filterOptions}
            siderTooltipProps={siderTooltipProps}
          />
        </div>

        <div className='h-1px bg-[var(--color-border-2)] mx-12px mb-6px' />

        {/* Breadcrumb */}
        <SiderBreadcrumb
          parts={breadcrumb}
          onSelect={(part) => {
            if (!part.id) {
              clearOrgSelection();
              return;
            }
            if (part.type === 'dept') handleSelectDept(part.id);
            if (part.type === 'team') handleSelectTeam(part.id);
            if (part.type === 'project') handleSelectProject(part.id);
          }}
          onClear={clearOrgSelection}
          siderTooltipProps={siderTooltipProps}
        />

        {/* Departments Section */}
        <SiderSectionLabel
          label={t('team.organization.departments', { defaultValue: 'Departments' })}
          count={filteredDepartments.length}
          collapsed={collapsedSections.has('departments')}
          onToggle={() => toggleSection('departments')}
          action={
            <div className='flex items-center gap-2px'>
              <Tooltip {...siderTooltipProps} content={t('team.organization.collapseAll')}>
                <Button
                  size='mini'
                  type='text'
                  aria-label={t('team.organization.collapseAll')}
                  icon={<FoldUpOne size={14} theme='outline' />}
                  className='!size-24px !p-0 text-t-secondary hover:text-primary'
                  onClick={collapseAll}
                />
              </Tooltip>
              <Tooltip {...siderTooltipProps} content={t('team.organization.addDepartment')}>
                <Button
                  size='mini'
                  type='text'
                  aria-label={t('team.organization.addDepartment')}
                  icon={<Plus size={14} theme='outline' />}
                  className='!size-24px !p-0 text-t-secondary hover:text-primary'
                  onClick={() => setEditEntity({ type: 'department', data: null, context: {} })}
                />
              </Tooltip>
            </div>
          }
        />

        {!collapsedSections.has('departments') && (
          <div className='flex flex-col gap-4px px-12px mt-6px pb-12px flex-1 min-h-0'>
            {filteredDepartments.length === 0 ? (
              <SiderEmptyState hasSearchQuery={!!searchQuery} />
            ) : (
              filteredDepartments.map((dept) => {
                const status = workingDepartmentIds.has(dept.id) ? 'working' : deptStatus(dept);
                const isSelected = selectedDepartmentId === dept.id;
                const isDeptExpanded = !collapsedDepts.has(dept.id);
                const deptTeams = allTeams.filter((teamItem) => teamItem.departmentId === dept.id);
                const deptProjects = projects.filter((p) => p.departmentId === dept.id);
                const activeDeptChatIds = activeDepartmentChatIds.get(dept.id);
                const hasActiveDeptProjects = activeProjects.some((project) => project.departmentId === dept.id);
                const subTab =
                  deptSubTabs[dept.id] ??
                  (activeFilter === 'active' ? (hasActiveDeptProjects ? 'projects' : 'chats') : 'chats');
                const deptChatsExpanded = activeFilter === 'active' || expandedDeptChats.has(dept.id);
                const deptChats = conversations
                  .filter((c) => {
                    if (c.departmentId !== dept.id) return false;
                    if (activeFilter === 'active' && !activeDeptChatIds?.has(c.id)) return false;
                    const hasContent =
                      c.messages.length > 0 || c.id === selectedConversationId || c.type === 'team_execution';
                    if (!hasContent) return false;
                    if (query) {
                      return c.title.toLowerCase().includes(query) || Boolean(c.summary?.toLowerCase().includes(query));
                    }
                    return true;
                  })
                  .toSorted((a, b) => b.timestamp - a.timestamp);

                const sharedCanonicalIds = new Set<string>();
                deptTeams.forEach((teamItem) =>
                  teamItem.specialistMembers.forEach((m) => {
                    if (m.assignedTeamIds.length > 1) sharedCanonicalIds.add(m.canonicalAgentId);
                  })
                );

                const memberVisible = (member: OrgAgentMember): boolean => {
                  if (activeFilter === 'all') return true;
                  if (activeFilter === 'shared') {
                    return member.assignedTeamIds.length > 1 || sharedCanonicalIds.has(member.canonicalAgentId);
                  }
                  const onDormantTeam = deptTeams.some(
                    (team) =>
                      teamStatus(team) === 'dormant' &&
                      teamRoster(team).some(
                        (person) => person.id === member.id || person.canonicalAgentId === member.canonicalAgentId
                      )
                  );
                  if (activeFilter === 'dormant') return member.status === 'dormant' || onDormantTeam;
                  return member.status !== 'dormant' && !onDormantTeam;
                };
                const departmentMembers = listDepartmentTeamMembers(dept).filter(memberVisible);

                const visibleProjects = activeFilter === 'active' ? activeProjects : deptProjects;
                const filteredProjects = visibleProjects.filter((proj) => {
                  if (activeFilter === 'all') return true;
                  if (activeFilter === 'shared') return proj.teamIds.length > 1;
                  if (activeFilter === 'dormant') return proj.status === 'dormant';
                  return (
                    proj.departmentId === dept.id &&
                    (dept.name.toLowerCase().includes(query) || proj.name.toLowerCase().includes(query))
                  );
                });

                const teamMatchesFilter = (team: OrgTeamNode): boolean => {
                  const selfMatches = (() => {
                    if (query) {
                      const matchesName = team.name.toLowerCase().includes(query);
                      const matchesMember = teamRoster(team).some((m) => m.name.toLowerCase().includes(query));
                      if (!matchesName && !matchesMember) return false;
                    }
                    if (activeFilter === 'all') return true;
                    if (activeFilter === 'shared') {
                      return team.specialistMembers.some((m) => m.assignedTeamIds.length > 1);
                    }
                    return teamStatus(team) === activeFilter;
                  })();
                  if (selfMatches) return true;
                  return (team.subTeams ?? []).some(teamMatchesFilter);
                };

                const filteredTeams = deptTeams.filter(teamMatchesFilter);

                const allDeptTeams = flattenTeams(deptTeams);
                const unassignedMembers = departmentMembers.filter(
                  (m) =>
                    !allDeptTeams.some((t) =>
                      teamRoster(t).some((tm) => tm.id === m.id || tm.canonicalAgentId === m.canonicalAgentId)
                    )
                );

                return (
                  <div
                    key={dept.id}
                    draggable={true}
                    onDragStart={(e) => handleDeptDragStart(e, dept.id)}
                    onDragOver={(e) => handleDeptDragOver(e, dept.id)}
                    onDragLeave={handleDeptDragLeave}
                    onDrop={(e) => handleDeptDrop(e, dept.id)}
                    onDragEnd={handleDeptDragEnd}
                    className={classNames(
                      'flex flex-col transition-all cursor-grab active:cursor-grabbing',
                      styles.deptCard,
                      isSelected && styles.deptCardSelected,
                      status === 'working' && styles.deptCardWorking,
                      draggedDeptId === dept.id && 'opacity-40',
                      deptDropIndicator?.id === dept.id &&
                        deptDropIndicator.position === 'top' &&
                        'border-t-2 border-[var(--color-primary-light-4)]',
                      deptDropIndicator?.id === dept.id &&
                        deptDropIndicator.position === 'bottom' &&
                        'border-b-2 border-[var(--color-primary-light-4)]'
                    )}
                  >
                    <SiderDepartmentHeader
                      department={dept}
                      status={status}
                      isSelected={isSelected}
                      isDuplicate={duplicateDeptNames.has(dept.name.trim().toLocaleLowerCase())}
                      isExpanded={isDeptExpanded}
                      teamsCount={deptTeams.length}
                      projectsCount={filteredProjects.length}
                      subTab={subTab}
                      onOpenChat={() => handleOpenDepartmentChat(dept.id)}
                      onOpenOverview={() => {
                        setSelectedDepartment(dept.id);
                        navigateOrgHome({ level: 'department', departmentId: dept.id });
                        setOrgViewMode('home');
                        onSessionClick?.();
                        void navigate('/organization');
                      }}
                      onNewChat={() => handleOpenDepartmentChat(dept.id, true)}
                      onToggleExpand={() => toggleDept(dept.id)}
                      onToggleSubTab={(tab) => setDeptSubTab(dept.id, tab)}
                      onAction={(action: DepartmentRowAction) => {
                        if (action === 'edit' || action === 'set-folder' || action === 'merge') {
                          handleOpenEntityEdit('department', dept, { departmentId: dept.id });
                          return;
                        }
                        if (action === 'add-project') {
                          openProjectModal(dept.id);
                          return;
                        }
                        if (action === 'add-repo-team') {
                          setRepoTeamDeptId(dept.id);
                          setRepoUrlInput('');
                          setRepoTeamNameInput('');
                          return;
                        }
                        setTargetDeptIdForTeam(dept.id);
                      }}
                      siderTooltipProps={siderTooltipProps}
                    />

                    {isDeptExpanded && (
                      <div
                        className={classNames(
                          'flex flex-col gap-2px px-8px py-6px animate-expand',
                          styles.deptCardScroll,
                          styles.customScrollbar
                        )}
                      >
                        {subTab === 'chats' ? (
                          <>
                            <SiderSubSectionLabel
                              label={t('team.organization.chatsTab', { defaultValue: 'Chats' })}
                              count={deptChats.length}
                              collapsed={!deptChatsExpanded}
                              onToggle={() =>
                                setExpandedDeptChats((previous) => {
                                  const next = new Set(previous);
                                  if (next.has(dept.id)) next.delete(dept.id);
                                  else next.add(dept.id);
                                  return next;
                                })
                              }
                              action={
                                <Tooltip
                                  {...siderTooltipProps}
                                  content={t('team.organization.newDepartmentHeadChat', {
                                    defaultValue: 'New Chat with Department Head',
                                  })}
                                  position='top'
                                >
                                  <Button
                                    type='text'
                                    size='mini'
                                    className='!size-18px !p-0 !min-w-18px flex items-center justify-center !text-t-tertiary hover:!text-t-primary'
                                    aria-label={t('team.organization.newDepartmentHeadChat', {
                                      defaultValue: 'New Chat with Department Head',
                                    })}
                                    icon={<Plus size={12} theme='outline' />}
                                    onClick={() => {
                                      setExpandedDeptChats((previous) => {
                                        const next = new Set(previous);
                                        next.add(dept.id);
                                        return next;
                                      });
                                      handleOpenDepartmentChat(dept.id, true);
                                    }}
                                  />
                                </Tooltip>
                              }
                            />
                            {deptChatsExpanded && (
                              <div className='flex flex-col gap-1px'>
                                {deptChats.length === 0 ? (
                                  <div className='flex items-center justify-between gap-6px px-6px py-4px text-xs text-t-tertiary'>
                                    <span>{t('team.organization.noChatsYet', { defaultValue: 'No chats yet' })}</span>
                                    <Button
                                      type='text'
                                      size='mini'
                                      className='!h-20px !px-6px !text-xs !text-primary'
                                      icon={<Plus size={11} theme='outline' />}
                                      onClick={() => handleOpenDepartmentChat(dept.id, true)}
                                    >
                                      {t('team.organization.newChat', { defaultValue: 'New chat' })}
                                    </Button>
                                  </div>
                                ) : (
                                  deptChats.map((conv) => {
                                    const projName = conv.projectId
                                      ? projects.find((p) => p.id === conv.projectId)?.name
                                      : undefined;
                                    const teamName =
                                      !projName && conv.teamId
                                        ? deptTeams.find((tm) => tm.id === conv.teamId)?.name
                                        : undefined;
                                    return (
                                      <SiderChatRow
                                        key={conv.id}
                                        conversation={conv}
                                        isSelected={selectedConversationId === conv.id}
                                        badge={projName || teamName}
                                        relativeTime={formatChatTime(conv.timestamp)}
                                        onSelect={() => handleSelectConversation(conv.id)}
                                        {...getChatRowProps(conv)}
                                      />
                                    );
                                  })
                                )}
                              </div>
                            )}
                          </>
                        ) : subTab === 'teams' ? (
                          <>
                            <SiderSubSectionLabel
                              label={t('team.organization.teams', { defaultValue: 'Teams' })}
                              count={filteredTeams.length}
                              action={
                                <Tooltip
                                  {...siderTooltipProps}
                                  content={t('team.organization.addRepoTeam', {
                                    defaultValue: 'Add GitHub Repo Team',
                                  })}
                                  position='top'
                                >
                                  <Button
                                    type='text'
                                    size='mini'
                                    className='!h-18px !px-4px !text-[11px] flex items-center gap-2px !text-primary'
                                    aria-label={t('team.organization.addRepoTeam', {
                                      defaultValue: 'Add GitHub Repo Team',
                                    })}
                                    icon={<Plus size={11} theme='outline' />}
                                    onClick={() => {
                                      setRepoTeamDeptId(dept.id);
                                      setRepoUrlInput('');
                                      setRepoTeamNameInput('');
                                    }}
                                  >
                                    {t('team.organization.departmentRepoTeams', { defaultValue: 'Repo Teams' })}
                                  </Button>
                                </Tooltip>
                              }
                            />
                            <div className='flex flex-col gap-1px'>
                              {filteredTeams.length === 0 ? (
                                <div className='px-6px py-4px text-xs text-t-tertiary'>
                                  {activeFilter === 'all'
                                    ? t('team.organization.noTeams', {
                                        defaultValue: 'No teams in this department yet.',
                                      })
                                    : t('team.organization.noMatchingTeams', { defaultValue: 'No matching teams.' })}
                                </div>
                              ) : (
                                filteredTeams.map((rootTeam) => {
                                  const renderTeamNode = (team: OrgTeamNode, depth: number): React.ReactNode => {
                                    const tStatus = teamStatus(team);
                                    const isTeamSelected = selectedTeamId === team.id;
                                    const isTeamExpanded = expandedTeamIds.has(team.id);
                                    const teamMembers = teamRoster(team).filter(memberVisible);
                                    const assistants = teamMembers.filter((member) => member.role === 'specialist');
                                    const leads = teamMembers.filter((member) => member.role !== 'specialist');
                                    const assistantsKey = `${team.id}:assistants`;
                                    const showAssistants = expandedMemberIds.has(assistantsKey) || Boolean(query);
                                    const childTeams = (team.subTeams ?? []).filter(teamMatchesFilter);
                                    const canAddSubTeam = depth < MAX_TEAM_DEPTH;
                                    const renderTeamMember = (member: OrgAgentMember) =>
                                      renderMemberThread(
                                        member,
                                        chatsWithMember(conversations, member, allAgentMembers, {
                                          departments: hierarchy.departments,
                                        }).filter(
                                          (chat) => chat.messages.length > 0 || chat.id === selectedConversationId
                                        ),
                                        team.id
                                      );
                                    return (
                                      <div
                                        key={team.id}
                                        className={classNames(
                                          'flex flex-col',
                                          depth > 1 && 'pl-12px border-l border-[var(--color-border-2)]/20 ml-8px'
                                        )}
                                      >
                                        <SiderTeamRow
                                          team={team}
                                          loading={openingTeamId === team.id}
                                          status={tStatus}
                                          isSelected={isTeamSelected}
                                          isExpanded={isTeamExpanded}
                                          onToggleExpand={() => toggleTeam(team.id)}
                                          onSelect={() => handleSelectTeam(team.id)}
                                          onEdit={(e) => {
                                            e?.stopPropagation();
                                            handleOpenEntityEdit('team', team, {
                                              departmentId: dept.id,
                                              teamId: team.id,
                                            });
                                          }}
                                          onNewChat={(e) => {
                                            e?.stopPropagation();
                                            handleNewTeamChat(dept.id, team);
                                          }}
                                          canAddSubTeam={canAddSubTeam}
                                          onAddSubTeam={(e) => {
                                            e?.stopPropagation();
                                            if (!canAddSubTeam) return;
                                            setNewSubTeamName('');
                                            setTargetDeptIdForTeam(dept.id);
                                            setTargetParentTeamIdForTeam(team.id);
                                          }}
                                          siderTooltipProps={siderTooltipProps}
                                        />
                                        {isTeamExpanded && (
                                          <>
                                            <div className='flex flex-col gap-1px pl-16px'>
                                              {conversations
                                                .filter(
                                                  (chat) =>
                                                    chat.teamId === team.id &&
                                                    !chat.projectId &&
                                                    chat.type !== 'agent_direct'
                                                )
                                                .toSorted((a, b) => b.timestamp - a.timestamp)
                                                .map((chat) => (
                                                  <SiderChatRow
                                                    key={chat.id}
                                                    conversation={chat}
                                                    isSelected={selectedConversationId === chat.id}
                                                    relativeTime={formatChatTime(chat.timestamp)}
                                                    onSelect={() => handleSelectConversation(chat.id)}
                                                    {...getChatRowProps(chat)}
                                                  />
                                                ))}
                                            </div>
                                            {teamMembers.length === 0 && childTeams.length === 0 ? (
                                              <div className='h-24px px-6px flex items-center text-xs text-t-tertiary pl-16px pr-4px border-l border-[var(--color-border-2)]/20 ml-10px'>
                                                {t('team.organization.noProjectMembers', {
                                                  defaultValue: 'No team members on this team.',
                                                })}
                                              </div>
                                            ) : (
                                              <>
                                                {teamMembers.length > 0 && (
                                                  <div className='flex flex-col gap-0.5px pl-16px pr-4px py-1px border-l border-[var(--color-border-2)]/20 ml-10px'>
                                                    {leads.map(renderTeamMember)}
                                                    {assistants.length > 0 && (
                                                      <>
                                                        <Button
                                                          type='text'
                                                          size='mini'
                                                          className='self-start'
                                                          aria-expanded={showAssistants}
                                                          aria-label={t('team.organization.memberAssistantsLabel', {
                                                            name: team.teamLeadAgent.name,
                                                          })}
                                                          onClick={() => toggleMemberCollapse(assistantsKey)}
                                                        >
                                                          {t('team.organization.memberAssistants', {
                                                            total: assistants.length,
                                                          })}
                                                        </Button>
                                                        {showAssistants && assistants.map(renderTeamMember)}
                                                      </>
                                                    )}
                                                  </div>
                                                )}
                                                {childTeams.length > 0 && (
                                                  <div className='flex flex-col gap-1px'>
                                                    {childTeams.map((child) => renderTeamNode(child, depth + 1))}
                                                  </div>
                                                )}
                                              </>
                                            )}
                                          </>
                                        )}
                                      </div>
                                    );
                                  };
                                  return renderTeamNode(rootTeam, 1);
                                })
                              )}
                              {unassignedMembers.length > 0 && (
                                <div className='mt-4px flex flex-col gap-0.5px'>
                                  <SiderSubSectionLabel
                                    label={t('team.organization.unassignedMembers', { defaultValue: 'Other members' })}
                                    count={unassignedMembers.length}
                                  />
                                  {unassignedMembers.map((member) =>
                                    renderMemberThread(
                                      member,
                                      chatsWithMember(conversations, member, allAgentMembers, {
                                        departments: hierarchy.departments,
                                      }).filter((c) => c.messages.length > 0 || c.id === selectedConversationId)
                                    )
                                  )}
                                </div>
                              )}
                            </div>
                          </>
                        ) : (
                          <>
                            <SiderSubSectionLabel
                              label={t('team.organization.projects', { defaultValue: 'Projects' })}
                              count={filteredProjects.length}
                            />
                            <div className='flex flex-col gap-1px'>
                              {filteredProjects.length === 0 ? (
                                <div className='px-6px py-4px text-xs text-t-tertiary'>
                                  {activeFilter === 'all'
                                    ? t('team.organization.noProjects', {
                                        defaultValue: 'No projects in this department.',
                                      })
                                    : t('team.organization.noMatchingProjects', {
                                        defaultValue: 'No matching projects.',
                                      })}
                                </div>
                              ) : (
                                filteredProjects.map((proj) => {
                                  const isProjectSelected = selectedProjectId === proj.id;
                                  const isProjectExpanded = expandedProjectIds.has(proj.id);
                                  const projectConversations = conversations
                                    .filter((c) => c.projectId === proj.id)
                                    .filter(
                                      (c) =>
                                        c.messages.length > 0 ||
                                        (c.backendTeamId && c.summary) ||
                                        c.id === selectedConversationId
                                    )
                                    .toSorted((a, b) => b.timestamp - a.timestamp);
                                  return (
                                    <div
                                      key={proj.id}
                                      draggable={true}
                                      onDragStart={(e) => handleProjectDragStart(e, proj.id)}
                                      onDragOver={(e) => handleProjectDragOver(e, proj.id)}
                                      onDragLeave={handleProjectDragLeave}
                                      onDrop={(e) => handleProjectDrop(e, proj.id)}
                                      onDragEnd={handleProjectDragEnd}
                                      className={classNames(
                                        'flex flex-col transition-all cursor-grab active:cursor-grabbing',
                                        draggedProjectId === proj.id && 'opacity-40',
                                        projectDropIndicator?.id === proj.id &&
                                          projectDropIndicator.position === 'top' &&
                                          'border-t-2 border-[var(--color-primary-light-4)]',
                                        projectDropIndicator?.id === proj.id &&
                                          projectDropIndicator.position === 'bottom' &&
                                          'border-b-2 border-[var(--color-primary-light-4)]'
                                      )}
                                    >
                                      <SiderProjectRow
                                        project={proj}
                                        isSelected={isProjectSelected}
                                        isExpanded={isProjectExpanded}
                                        onToggleExpand={() => toggleProject(proj.id)}
                                        onOpenChat={() => handleOpenProjectChat(proj.id)}
                                        onEdit={(e) => {
                                          e?.stopPropagation();
                                          handleOpenEntityEdit('project', proj, {
                                            departmentId: proj.departmentId,
                                            teamId: proj.teamIds?.[0],
                                          });
                                        }}
                                        onNewChat={(e) => {
                                          e?.stopPropagation();
                                          handleNewChat(dept.id, proj);
                                        }}
                                        siderTooltipProps={siderTooltipProps}
                                      />
                                      {isProjectExpanded && (
                                        <div className='flex flex-col gap-0.5px pl-16px pr-4px py-1px border-l border-[var(--color-border-2)]/20 ml-10px'>
                                          {projectConversations.length > 0 &&
                                            projectConversations.map((conv) => {
                                              const isChatSelected = selectedConversationId === conv.id;
                                              return (
                                                <SiderChatRow
                                                  key={conv.id}
                                                  conversation={conv}
                                                  isSelected={isChatSelected}
                                                  relativeTime={formatChatTime(conv.timestamp)}
                                                  onSelect={() => {
                                                    setSelectedDepartment(dept.id);
                                                    setSelectedProject(proj.id);
                                                    handleSelectConversation(conv.id);
                                                  }}
                                                  {...getChatRowProps(conv)}
                                                />
                                              );
                                            })}
                                          {projectConversations.length === 0 && (
                                            <div className='h-24px px-6px flex items-center text-xs text-t-tertiary'>
                                              {t('team.organization.noChats', { defaultValue: 'No chats yet.' })}
                                            </div>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        <div className='h-1px bg-[var(--color-border-2)] mx-10px my-4px' />
      </div>

      {/* Modals */}

      <Modal
        title={t('team.organization.addTeam', { defaultValue: 'Add Sub-Team' })}
        visible={Boolean(targetDeptIdForTeam)}
        onOk={handleConfirmAddTeam}
        onCancel={() => {
          setTargetDeptIdForTeam(null);
          setTargetParentTeamIdForTeam(null);
        }}
        okText={t('team.organization.save', { defaultValue: 'Save' })}
        okButtonProps={{ disabled: !newSubTeamName.trim() }}
      >
        <Input value={newSubTeamName} onChange={setNewSubTeamName} onPressEnter={handleConfirmAddTeam} autoFocus />
      </Modal>
      <Modal
        title={t('team.organization.addRepoTeamTitle', {
          defaultValue: 'Add GitHub Repo Team to {{name}}',
          name: hierarchy.departments.find((d) => d.id === repoTeamDeptId)?.name || '',
        })}
        visible={Boolean(repoTeamDeptId)}
        confirmLoading={addingRepoTeam}
        onOk={async () => {
          const trimmedUrl = repoUrlInput.trim();
          if (!repoTeamDeptId || !trimmedUrl) return;
          const dept = hierarchy.departments.find((d) => d.id === repoTeamDeptId);
          setAddingRepoTeam(true);
          try {
            const res = await ipcBridge.org.executeTool({
              tool: 'attach_repo_team',
              args: {
                repo_url: trimmedUrl,
                department_id: repoTeamDeptId,
                ...(repoTeamNameInput.trim() ? { name: repoTeamNameInput.trim() } : {}),
              },
              role: 'department_head',
              deptId: repoTeamDeptId,
              deptWorkspacePath: dept?.workspacePath ?? undefined,
            });
            if (!res.success) {
              Message.error(
                t('team.organization.repoTeamFailed', {
                  defaultValue: 'Failed to add repo team: {{error}}',
                  error: res.error || 'Unknown error',
                })
              );
              return;
            }
            await refreshFromDurableStore();
            setDeptSubTab(repoTeamDeptId, 'teams');
            setCollapsedDepts((prev) => {
              const next = new Set(prev);
              next.delete(repoTeamDeptId);
              return next;
            });
            const createdName =
              (res.result as { name?: string } | undefined)?.name || repoTeamNameInput.trim() || trimmedUrl;
            Message.success(
              t('team.organization.repoTeamAdded', {
                defaultValue: 'GitHub Repo Team "{{name}}" added',
                name: createdName,
              })
            );
            setRepoTeamDeptId(null);
            setRepoUrlInput('');
            setRepoTeamNameInput('');
          } catch (err) {
            Message.error(
              t('team.organization.repoTeamFailed', {
                defaultValue: 'Failed to add repo team: {{error}}',
                error: err instanceof Error ? err.message : String(err),
              })
            );
          } finally {
            setAddingRepoTeam(false);
          }
        }}
        onCancel={() => {
          setRepoTeamDeptId(null);
          setRepoUrlInput('');
          setRepoTeamNameInput('');
        }}
        okText={t('team.organization.save', { defaultValue: 'Save' })}
        okButtonProps={{ disabled: !repoUrlInput.trim() }}
      >
        <div className='flex flex-col gap-12px'>
          <div className='flex flex-col gap-4px'>
            <span className='text-xs text-t-secondary'>
              {t('team.organization.repoUrlLabel', { defaultValue: 'GitHub Repository URL' })}
            </span>
            <Input
              value={repoUrlInput}
              onChange={setRepoUrlInput}
              placeholder={t('team.organization.repoUrlPlaceholder', {
                defaultValue: 'https://github.com/owner/repository',
              })}
              autoFocus
            />
          </div>
          <div className='flex flex-col gap-4px'>
            <span className='text-xs text-t-secondary'>
              {t('team.organization.repoTeamNameOptional', { defaultValue: 'Team Name (optional)' })}
            </span>
            <Input
              value={repoTeamNameInput}
              onChange={setRepoTeamNameInput}
              placeholder={t('team.organization.repoTeamNamePlaceholder', {
                defaultValue: 'Defaults to repository name',
              })}
            />
          </div>
        </div>
      </Modal>
      <OrgProjectModal
        visible={projectModal.visible}
        project={projectModal.project}
        defaultDepartmentId={projectModal.departmentId}
        defaultTeamId={projectModal.teamId}
        onClose={() => setProjectModal({ visible: false, project: null })}
      />
      <OrgDepartmentModal
        visible={Boolean(editingDepartmentId)}
        department={hierarchy.departments.find((d) => d.id === editingDepartmentId) ?? null}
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
      <Modal
        title={t('team.allMembers', { defaultValue: 'All members' })}
        visible={allMembersVisible}
        footer={null}
        onCancel={() => setAllMembersVisible(false)}
      >
        <div className='max-h-60vh overflow-y-auto flex flex-col gap-4px'>
          {organizationMembers.map(({ member, departmentId, teamId, teamName }) => (
            <div
              key={`${teamId}:${member.id}`}
              className='flex items-center justify-between gap-8px px-6px py-4px rounded-6px hover:bg-fill-2'
            >
              <div className='min-w-0'>
                <div className='truncate text-xs text-t-primary'>{member.name}</div>
                <div className='truncate text-xs text-t-tertiary'>
                  {teamName} · {member.title || member.role}
                </div>
              </div>
              <Button
                size='mini'
                onClick={() => {
                  setAllMembersVisible(false);
                  setEditEntity({ type: 'member', data: member, context: { departmentId, teamId } });
                }}
              >
                {t('common.edit', { defaultValue: 'Edit' })}
              </Button>
            </div>
          ))}
        </div>
      </Modal>
      <OrgCronJobManager open={showOrgCronJobManager} onClose={() => setShowOrgCronJobManager(false)} />
    </div>
  );
};

export default React.memo(OrganizationSiderContent);
