/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import classNames from 'classnames';
import { Tooltip, Modal, Input, Message, Button, Popover } from '@arco-design/web-react';
import { useNavigate, useLocation } from 'react-router-dom';
import useSWR from 'swr';
import { ipcBridge } from '@/common';
import {
  buildUnifiedRecentChats,
  computeVisibleRecentChatLimit,
  normalizeTimestampMs,
  type UnifiedRecentChatItem,
} from '@/common/org/recentChats';
import type { ITeamRunEvent, TTeam } from '@/common/types/team/teamTypes';
import { removeStack } from '@/renderer/utils/common';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@renderer/hooks/context/AuthContext';
import { useOptionalConversationHistoryContext } from '@renderer/hooks/context/ConversationHistoryContext';
import type { SiderTooltipProps } from '@renderer/utils/ui/siderTooltip';
import { formatNumber } from '@/renderer/services/i18n/format';
import { getOrgStoreSnapshot, useOrgStore } from '@/renderer/pages/organization/store/useOrgStore';
import {
  fillBlankSplitPane,
  getPinnedPrimaryPane,
  hasBlankSplitPane,
  openSplitPane,
  prepareSplitViewForLeftNavigation,
  setSplitSiderScopeOverride,
  usePinnedPrimaryPane,
  useSplitPanes,
} from '@/renderer/pages/conversation/splitViewStore';
import { computeLifecycleStatus, ORG_THEME_PALETTE } from '@/renderer/pages/organization/utils/orgTheme';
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
import { newChatRuntime } from '@/renderer/pages/organization/utils/openOrgChat';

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
import { useSiderTeamRunning } from './useSiderTeamRunning';
import OrgCronJobManager from '@/renderer/pages/organization/components/OrgCronJobManager';
import type { DepartmentRowAction } from './SiderDepartmentHeader';

import {
  Browser,
  Calendar,
  NetworkTree,
  SunOne,
  Wallet,
  Checklist,
  Plus,
  Lightning,
  LinkCloud,
  Mail,
  FoldUpOne,
  Voice,
  Home,
  Shield,
  Up,
  Down,
  History,
  PreviewClose,
  PreviewOpen,
  Heart,
  ApplicationOne,
} from '@icon-park/react';
import { navigateOrgHome } from '@/renderer/pages/organization/home/useOrgHomeStore';
import { useLifeLayoutStore } from '@/renderer/pages/organization/ecosystem/store';
import { openOrgCardPopout, useOrgCardPopoutWindows } from '@/renderer/pages/organization/popout';

const RECENT_CEO_CHAT_COUNT = 2;
const RECENT_ORG_CHAT_LIMIT = 6;
const RECENT_CHATS_STORAGE_KEY = 'aionui:org-recent-chats-v1';
const MAX_TRACKED_RECENT_CHATS = 60;
const QUICK_LINK_TOP_COUNT = 4;
const QUICK_LINK_USAGE_STORAGE_KEY = 'aionui:org-quick-link-usage-v1';
const UI_STORAGE_KEY = 'aionui:org-ui';

type QuickLinkId =
  | 'home'
  | 'planner'
  | 'jarvis'
  | 'automation'
  | 'email_routing'
  | 'canvas'
  | 'digest'
  | 'costs'
  | 'health'
  | 'command_center'
  | 'connected_accounts'
  | 'social_browser';

type QuickLinkUsageRecord = {
  count: number;
  lastUsedAt: number;
};

type QuickLinkUsageMap = Partial<Record<QuickLinkId, QuickLinkUsageRecord>>;

const QUICK_LINK_DEFAULT_ORDER: readonly QuickLinkId[] = [
  'home',
  'planner',
  'jarvis',
  'automation',
  'email_routing',
  'canvas',
  'digest',
  'costs',
  'health',
  'command_center',
  'connected_accounts',
  'social_browser',
];

const EXTRA_POPOUT_CARD_IDS: readonly QuickLinkId[] = ['command_center', 'connected_accounts', 'social_browser'];

const ACTIVE_CHAT_STATUSES = new Set(['working', 'running', 'streaming', 'thinking', 'in_progress', 'starting']);

type OrgConversationWithRuntimeMeta = OrgConversation & {
  modifyTime?: number | string;
  createTime?: number | string;
  status?: string;
};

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
    projects: scopedProjects,
    organizationProjects,
    members: storeMembers = [],
    conversations: scopedConversations,
    organizationConversations,
    nodeStatuses,
    setActiveScope,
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
    openConversationIds = [],
    setSelectedConversationId,
    workingConversationIds = [],
    openConversationSideBySide,
    deleteOrgConversation,
    renameOrgConversation,
    openChat,
    openTeamChat,
    openProjectTeamChat,
    refreshFromDurableStore,
    reorderDepartments,
    reorderProjects,
    activeFilter: storeActiveFilter,
    setActiveFilter: storeSetActiveFilter,
  } = useOrgStore();

  // Organization sidebar always renders Organization projects and chats even
  // when the main route is a Workplace chat (sidebar-only scope switch).
  const projects = organizationProjects ?? scopedProjects;
  const storedConversations = organizationConversations ?? scopedConversations;

  const activateOrganizationRoute = useCallback(() => {
    setSplitSiderScopeOverride(null);
    setActiveScope?.('organization');
  }, [setActiveScope]);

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
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(() => {
    const initial = new Set<string>(['recentChats']);
    try {
      const raw = localStorage.getItem(UI_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.showRecentChats === true) {
          initial.delete('recentChats');
        }
        if (parsed && parsed.showDepartments === false) {
          initial.add('departments');
        }
      }
    } catch {}
    return initial;
  });
  const [showAllRecentChats, setShowAllRecentChats] = useState(false);
  const [showAllQuickLinks, setShowAllQuickLinks] = useState(false);
  const [collapsedRecentPopoverOpen, setCollapsedRecentPopoverOpen] = useState(false);
  const [quickLinkUsage, setQuickLinkUsage] = useState<QuickLinkUsageMap>(() => {
    try {
      const raw = localStorage.getItem(QUICK_LINK_USAGE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return parsed as QuickLinkUsageMap;
        }
      }
    } catch {}
    return {};
  });
  const [recentChatOpenedAt, setRecentChatOpenedAt] = useState<Record<string, number>>(() => {
    try {
      const raw = localStorage.getItem(RECENT_CHATS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return parsed as Record<string, number>;
        }
      }
    } catch {}
    return {};
  });
  const [runningBackendTeamIds, setRunningBackendTeamIds] = useState<Set<string>>(() => new Set());
  const prevActiveChatIdsRef = useRef<Set<string> | null>(null);
  const splitPanes = useSplitPanes();
  const pinnedPrimaryPane = usePinnedPrimaryPane();

  // Normal / regular chats and their live generating state from ConversationHistoryContext (optional for isolated tests)
  const conversationHistory = useOptionalConversationHistoryContext();
  const normalConversations = conversationHistory?.conversations ?? [];
  const isNormalConversationWorking = useCallback(
    (convId: string): boolean => Boolean(conversationHistory?.isConversationGenerating(convId)),
    [conversationHistory]
  );

  // Native / Workplace teams (shares SWR cache key with useTeamList; degrades cleanly if team IPC is unmocked)
  let authUserId = 'system_default_user';
  try {
    const auth = useAuth();
    if (auth?.user?.id) authUserId = auth.user.id;
  } catch {
    // Isolated tests rendered without AuthProvider
  }
  const hasTeamListIpc = typeof ipcBridge?.team?.list?.invoke === 'function';
  const { data: rawNativeTeams, mutate: mutateNativeTeams } = useSWR<TTeam[]>(
    hasTeamListIpc ? `teams/${authUserId}` : null,
    async () => {
      try {
        const list = await ipcBridge.team.list.invoke({ user_id: authUserId });
        return Array.isArray(list) ? list : [];
      } catch {
        return [];
      }
    },
    { revalidateOnFocus: false }
  );
  const nativeTeams = useMemo(() => (Array.isArray(rawNativeTeams) ? rawNativeTeams : []), [rawNativeTeams]);

  useEffect(() => {
    const teamBridge = ipcBridge?.team;
    if (!teamBridge) return;
    return removeStack(
      teamBridge.listChanged?.on?.(() => void mutateNativeTeams()) ?? (() => {}),
      teamBridge.created?.on?.(() => void mutateNativeTeams()) ?? (() => {}),
      teamBridge.removed?.on?.(() => void mutateNativeTeams()) ?? (() => {}),
      teamBridge.renamed?.on?.(() => void mutateNativeTeams()) ?? (() => {})
    );
  }, [mutateNativeTeams]);

  const isSiderTeamRunning = useSiderTeamRunning(nativeTeams);
  const isNativeTeamWorking = useCallback(
    (teamId: string): boolean => isSiderTeamRunning(teamId) || runningBackendTeamIds.has(teamId),
    [isSiderTeamRunning, runningBackendTeamIds]
  );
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

  const isLifeActive = location.pathname === '/organization' && orgViewMode === 'life';
  const isHomeActive = location.pathname === '/organization' && orgViewMode === 'home';
  const isPlanner2027Active = isHomeActive && new URLSearchParams(location.search).get('tab') === 'planner';
  const { sidebarCards, applySidebarCommand } = useLifeLayoutStore();
  const popoutWindows = useOrgCardPopoutWindows();
  const popoutByKey = useMemo(() => new Map(popoutWindows.map((w) => [w.cardKey, w])), [popoutWindows]);
  const isCanvasActive = location.pathname === '/organization' && orgViewMode === 'canvas';
  const isCommandCenterActive = location.pathname === '/organization' && orgViewMode === 'command_center';
  const isAutomationsActive = location.pathname === '/automation';
  const isEmailRoutingActive = location.pathname === '/email-routing';
  const isTodayActive = location.pathname === '/today';
  const isCostsActive = location.pathname === '/costs';
  const isHealthActive = location.pathname === '/org-health';
  const isSocialBrowserActive = location.pathname === '/social-browser';
  const isConnectedAccountsActive =
    location.pathname === '/settings/tools' && new URLSearchParams(location.search).get('tab') === 'accounts';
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

  const showRecentChats = !collapsedSections.has('recentChats');
  const showDepartments = !collapsedSections.has('departments');

  useEffect(() => {
    try {
      const raw = localStorage.getItem(UI_STORAGE_KEY);
      let existing: Record<string, unknown> = {};
      if (raw) {
        try {
          const parsed: unknown = JSON.parse(raw);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            existing = parsed as Record<string, unknown>;
          }
        } catch {}
      }
      localStorage.setItem(
        UI_STORAGE_KEY,
        JSON.stringify({ ...existing, deptSubTabs, showQuickLinks, showRecentChats, showDepartments })
      );
    } catch {}
  }, [deptSubTabs, showQuickLinks, showRecentChats, showDepartments]);

  const recordQuickLinkUse = useCallback((id: QuickLinkId) => {
    const now = Date.now();
    setQuickLinkUsage((prev) => {
      const current = prev[id];
      const next: QuickLinkUsageMap = {
        ...prev,
        [id]: {
          count: (current?.count ?? 0) + 1,
          lastUsedAt: now,
        },
      };
      try {
        localStorage.setItem(QUICK_LINK_USAGE_STORAGE_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  const recordRecentChatOpenBatch = useCallback((conversationIds: string[]) => {
    const validIds = conversationIds.filter(Boolean);
    if (validIds.length === 0) return;
    const now = Date.now();
    setRecentChatOpenedAt((prev) => {
      const merged: Record<string, number> = { ...prev };
      for (const id of validIds) {
        merged[id] = now;
      }
      const entries = Object.entries(merged)
        .toSorted((a, b) => b[1] - a[1])
        .slice(0, MAX_TRACKED_RECENT_CHATS);
      const next = Object.fromEntries(entries);
      try {
        localStorage.setItem(RECENT_CHATS_STORAGE_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  const recordRecentChatOpen = useCallback(
    (conversationId: string) => {
      if (!conversationId) return;
      recordRecentChatOpenBatch([conversationId]);
    },
    [recordRecentChatOpenBatch]
  );

  useEffect(() => {
    const teamBridge = ipcBridge?.team;
    if (!teamBridge?.runStarted?.on) return;
    const handleRunActive = (event: ITeamRunEvent) => {
      if (!event?.team_id) return;
      setRunningBackendTeamIds((prev) => {
        if (prev.has(event.team_id)) return prev;
        const next = new Set(prev);
        next.add(event.team_id);
        return next;
      });
    };
    const handleRunUpdated = (event: ITeamRunEvent) => {
      if (!event?.team_id) return;
      const slots = event.slot_work ?? [];
      const isActive =
        ACTIVE_CHAT_STATUSES.has(String(event.status || '').toLowerCase()) ||
        slots.some((slot) => ACTIVE_CHAT_STATUSES.has(String(slot.state || '').toLowerCase()));
      setRunningBackendTeamIds((prev) => {
        if (isActive && !prev.has(event.team_id)) {
          const next = new Set(prev);
          next.add(event.team_id);
          return next;
        }
        if (!isActive && prev.has(event.team_id)) {
          const next = new Set(prev);
          next.delete(event.team_id);
          return next;
        }
        return prev;
      });
    };
    const handleRunInactive = (event: ITeamRunEvent) => {
      if (!event?.team_id) return;
      setRunningBackendTeamIds((prev) => {
        if (!prev.has(event.team_id)) return prev;
        const next = new Set(prev);
        next.delete(event.team_id);
        return next;
      });
    };
    return removeStack(
      teamBridge.runAccepted?.on?.(handleRunActive) ?? (() => {}),
      teamBridge.runStarted.on(handleRunActive),
      teamBridge.runUpdated?.on?.(handleRunUpdated) ?? (() => {}),
      teamBridge.runCompleted?.on?.(handleRunInactive) ?? (() => {}),
      teamBridge.runCancelled?.on?.(handleRunInactive) ?? (() => {}),
      teamBridge.runFailed?.on?.(handleRunInactive) ?? (() => {})
    );
  }, []);

  useEffect(() => {
    if (selectedConversationId) {
      recordRecentChatOpen(selectedConversationId);
    }
  }, [selectedConversationId, recordRecentChatOpen]);

  // Sync recent-chat open timestamps across Electron windows (e.g. pop-out card -> main window)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== RECENT_CHATS_STORAGE_KEY || !event.newValue) return;
      try {
        const parsed = JSON.parse(event.newValue) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
        const incoming = parsed as Record<string, number>;
        setRecentChatOpenedAt((prev) => {
          let changed = false;
          const next: Record<string, number> = { ...prev };
          for (const [id, ts] of Object.entries(incoming)) {
            if (typeof ts === 'number' && Number.isFinite(ts) && ts > (next[id] ?? 0)) {
              next[id] = ts;
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      } catch {
        // Ignore malformed storage updates
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const workingConversationIdSet = useMemo(() => new Set(workingConversationIds), [workingConversationIds]);

  const openSplitPaneIds = useMemo(() => {
    const ids = new Set<string>();
    for (const pane of splitPanes) {
      if (pane.status !== 'empty' && pane.conversationId) {
        ids.add(pane.conversationId);
      }
    }
    if (pinnedPrimaryPane?.conversationId) {
      ids.add(pinnedPrimaryPane.conversationId);
    }
    return ids;
  }, [splitPanes, pinnedPrimaryPane]);

  const isConversationWorking = useCallback(
    (conv: OrgConversation): boolean => {
      if (workingConversationIdSet.has(conv.id)) return true;
      if (conv.backendTeamId && runningBackendTeamIds.has(conv.backendTeamId)) return true;
      const runtimeStatus = (conv as OrgConversationWithRuntimeMeta).status;
      if (typeof runtimeStatus === 'string' && ACTIVE_CHAT_STATUSES.has(runtimeStatus.toLowerCase())) {
        return true;
      }
      return false;
    },
    [workingConversationIdSet, runningBackendTeamIds]
  );

  useEffect(() => {
    const currentActiveIds = new Set<string>();
    for (const id of workingConversationIds) {
      if (id) currentActiveIds.add(id);
    }
    for (const id of openSplitPaneIds) {
      if (id) currentActiveIds.add(id);
    }
    if (runningBackendTeamIds.size > 0) {
      for (const conv of conversations) {
        if (conv.backendTeamId && runningBackendTeamIds.has(conv.backendTeamId)) {
          currentActiveIds.add(conv.id);
        }
      }
    }
    for (const team of nativeTeams) {
      if (team?.id && isNativeTeamWorking(team.id)) {
        currentActiveIds.add(team.id);
      }
    }
    for (const conv of normalConversations) {
      if (conv?.id && isNormalConversationWorking(conv.id)) {
        currentActiveIds.add(conv.id);
      }
    }
    const prevActive = prevActiveChatIdsRef.current;
    prevActiveChatIdsRef.current = currentActiveIds;
    if (prevActive === null) return;

    const transitionedIds: string[] = [];
    for (const id of currentActiveIds) {
      if (!prevActive.has(id)) {
        transitionedIds.push(id);
      }
    }
    for (const id of prevActive) {
      if (!currentActiveIds.has(id)) {
        transitionedIds.push(id);
      }
    }
    if (transitionedIds.length > 0) {
      recordRecentChatOpenBatch(transitionedIds);
    }
  }, [
    workingConversationIds,
    openSplitPaneIds,
    runningBackendTeamIds,
    conversations,
    nativeTeams,
    isNativeTeamWorking,
    normalConversations,
    isNormalConversationWorking,
    recordRecentChatOpenBatch,
  ]);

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
    setShowAllRecentChats(false);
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

  const getActiveOrgSideBySideLeftPaneId = (): string | undefined => {
    if (location.pathname !== '/organization') return undefined;
    if (orgViewMode !== 'chat' && orgViewMode !== 'split') return undefined;
    const validOpenIds = openConversationIds.filter((id) => conversations.some((chat) => chat.id === id));
    return validOpenIds.length > 1 ? validOpenIds[0] : undefined;
  };

  const handleNewCeoChat = () => {
    onSessionClick?.();
    const rootCeoAgent = hierarchy.rootCeo.ceoAgent;
    const latestCeoConv = ceoConversations[0];
    const newConvId = `conv-ceo-${Date.now()}`;
    const newConvTitle = t('team.organization.newChat', { defaultValue: 'New chat' });
    addOrgConversation({
      ...newChatRuntime(latestCeoConv, rootCeoAgent),
      id: newConvId,
      title: newConvTitle,
      type: 'ceo_directive',
      mode: 'organization',
      sourceNodeId: 'root-ceo',
      targetNodeId: 'root-ceo',
      targetAgentId: rootCeoAgent.id,
      targetAgentName: rootCeoAgent.name,
      targetRole: rootCeoAgent.role,
      targetAgentModel: rootCeoAgent.model,
      timestamp: Date.now(),
      summary: '',
      messages: [],
    });
    if (hasBlankSplitPane()) {
      fillBlankSplitPane({ scope: 'organization', conversationId: newConvId, name: newConvTitle });
      return;
    }
    prepareSplitViewForLeftNavigation();
    const leftPaneId = getActiveOrgSideBySideLeftPaneId();
    activateOrganizationRoute();
    clearOrgSelection();
    if (leftPaneId) {
      setSelectedConversationId(newConvId, leftPaneId);
    } else {
      setSelectedConversationId(newConvId);
    }
    if (!leftPaneId || orgViewMode !== 'split') {
      setOrgViewMode('chat');
    }
    void navigate('/organization');
  };

  const handleOpenCeoChat = () => {
    onSessionClick?.();
    activateOrganizationRoute();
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
    const elapsed = now - normalizeTimestampMs(timestamp);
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
      const result = openChat(
        createNew ? { type: 'department_head', id: deptId, createNew: true } : { type: 'department_head', id: deptId },
        { scope: 'organization', select: false }
      );
      const snap = getOrgStoreSnapshot();
      const orgChats = snap.organizationConversations ?? snap.conversations;
      const newId = result?.conversationId ?? snap.selectedConversationId;
      if (newId) {
        const newChat = orgChats.find((c) => c.id === newId);
        fillBlankSplitPane({ scope: 'organization', conversationId: newId, name: newChat?.title });
        if (!getPinnedPrimaryPane() && prevId && prevId !== newId && snap.activeScope === 'organization') {
          setSelectedConversationId(prevId);
        }
      }
      onSessionClick?.();
      return;
    }
    prepareSplitViewForLeftNavigation();
    const leftPaneId = createNew ? getActiveOrgSideBySideLeftPaneId() : undefined;
    activateOrganizationRoute();
    setSelectedDepartment(deptId);
    setSelectedTeam(null);
    setSelectedProject(null);
    if (leftPaneId) {
      openChat({ type: 'department_head', id: deptId, createNew: true }, { paneConversationId: leftPaneId });
    } else {
      openChat(
        createNew ? { type: 'department_head', id: deptId, createNew: true } : { type: 'department_head', id: deptId }
      );
    }
    onSessionClick?.();
    void navigate('/organization');
  };

  const handleOpenProjectChat = (projectId: string) => {
    if (hasBlankSplitPane()) {
      const prevId = selectedConversationId;
      const existingProjChat = conversations
        .filter((c) => c.projectId === projectId)
        .toSorted((a, b) => b.timestamp - a.timestamp)[0];
      if (existingProjChat) {
        fillBlankSplitPane({
          scope: 'organization',
          conversationId: existingProjChat.id,
          name: existingProjChat.title,
        });
        onSessionClick?.();
        return;
      }
      const result = openChat({ type: 'project_head', id: projectId }, { scope: 'organization', select: false });
      const snap = getOrgStoreSnapshot();
      const orgChats = snap.organizationConversations ?? snap.conversations;
      const newId = result?.conversationId ?? snap.selectedConversationId;
      if (newId) {
        const newChat = orgChats.find((c) => c.id === newId);
        fillBlankSplitPane({ scope: 'organization', conversationId: newId, name: newChat?.title });
        if (!getPinnedPrimaryPane() && prevId && prevId !== newId && snap.activeScope === 'organization') {
          setSelectedConversationId(prevId);
        }
      } else if (openProjectTeamChat) {
        void openProjectTeamChat(projectId).then((backendTeamId) => {
          const latestSnap = getOrgStoreSnapshot();
          const latestOrgChats = latestSnap.organizationConversations ?? latestSnap.conversations;
          const created = latestOrgChats.find(
            (c) => (backendTeamId && c.backendTeamId === backendTeamId) || c.projectId === projectId
          );
          if (created) {
            fillBlankSplitPane({ scope: 'organization', conversationId: created.id, name: created.title });
          }
        });
      }
      onSessionClick?.();
      return;
    }
    activateOrganizationRoute();
    setSelectedProject(projectId);
    openChat({ type: 'project_head', id: projectId });
    onSessionClick?.();
    void navigate('/organization');
  };

  const handleOpenMemberChat = (memberId: string) => {
    if (hasBlankSplitPane()) {
      const prevId = selectedConversationId;
      const result = openChat(
        { type: 'member', id: memberId, createNew: true },
        { scope: 'organization', select: false }
      );
      const snap = getOrgStoreSnapshot();
      const orgChats = snap.organizationConversations ?? snap.conversations;
      const newId = result?.conversationId ?? snap.selectedConversationId;
      if (newId) {
        const newChat = orgChats.find((c) => c.id === newId);
        fillBlankSplitPane({ scope: 'organization', conversationId: newId, name: newChat?.title });
        if (!getPinnedPrimaryPane() && prevId && prevId !== newId && snap.activeScope === 'organization') {
          setSelectedConversationId(prevId);
        }
      }
      onSessionClick?.();
      return;
    }
    prepareSplitViewForLeftNavigation();
    const leftPaneId = getActiveOrgSideBySideLeftPaneId();
    activateOrganizationRoute();
    if (leftPaneId) {
      openChat({ type: 'member', id: memberId, createNew: true }, { paneConversationId: leftPaneId });
    } else {
      openChat({ type: 'member', id: memberId, createNew: true });
    }
    onSessionClick?.();
    void navigate('/organization');
  };

  const handleSelectConversation = (conversationId: string) => {
    recordRecentChatOpen(conversationId);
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
    activateOrganizationRoute();
    if (chat) {
      setSelectedTeam(chat.teamId || null);
      setSelectedProject(chat.projectId || null);
      const resolvedDeptId =
        chat.departmentId ||
        (chat.projectId ? projects.find((p) => p.id === chat.projectId)?.departmentId : undefined) ||
        (chat.teamId ? allTeams.find((item) => item.id === chat.teamId)?.departmentId : undefined);
      if (resolvedDeptId) setSelectedDepartment(resolvedDeptId);
    }
    setSelectedConversationId(conversationId);
    setOrgViewMode('chat');
    onSessionClick?.();
    void navigate('/organization');
  };

  const handleSelectRecentChat = (conv: OrgConversation) => {
    recordRecentChatOpen(conv.id);
    if (conv.type === 'ceo_directive' && !conv.departmentId && !conv.projectId && !conv.teamId) {
      if (hasBlankSplitPane()) {
        const isActivePrimary = selectedConversationId === conv.id && !getPinnedPrimaryPane();
        if (!isActivePrimary) {
          fillBlankSplitPane({
            scope: 'organization',
            conversationId: conv.id,
            name: conv.title,
          });
        }
        onSessionClick?.();
        return;
      }
      activateOrganizationRoute();
      clearOrgSelection();
      setSelectedConversationId(conv.id);
      setOrgViewMode('chat');
      onSessionClick?.();
      void navigate('/organization');
      return;
    }
    handleSelectConversation(conv.id);
  };

  const getChatRowProps = (conv: OrgConversation) => ({
    isWorking: isConversationWorking(conv),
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
          activateOrganizationRoute();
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
    const leftPaneId = !fillBlank && createNew ? getActiveOrgSideBySideLeftPaneId() : undefined;
    if (!fillBlank) {
      prepareSplitViewForLeftNavigation();
      activateOrganizationRoute();
      void navigate('/organization');
    }
    try {
      const createdChatId = leftPaneId
        ? await openTeamChat(teamId, createNew, leftPaneId)
        : await openTeamChat(teamId, createNew);
      if (fillBlank) {
        const snap = getOrgStoreSnapshot();
        const orgChats = snap.organizationConversations ?? snap.conversations;
        const newId = (typeof createdChatId === 'string' ? createdChatId : undefined) ?? snap.selectedConversationId;
        if (newId) {
          const newChat = orgChats.find((c) => c.id === newId);
          fillBlankSplitPane({ scope: 'organization', conversationId: newId, name: newChat?.title });
          if (!getPinnedPrimaryPane() && prevId && prevId !== newId && snap.activeScope === 'organization') {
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
    activateOrganizationRoute();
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
    const hasConfiguredTeam =
      Boolean(proj.backendTeamId || proj.cliDefaults?.leaderAssistantId || proj.leadAssistantId) ||
      conversations.some((c) => c.projectId === proj.id && Boolean(c.backendTeamId));
    if (!hasConfiguredTeam) {
      // First chat for a new project: open the project view so it asks for the
      // team leader CLI once before creating the backend team. Keep any right-side
      // pane open in SplitViewLayout rather than collapsing into a full-width view.
      prepareSplitViewForLeftNavigation(location.pathname);
      activateOrganizationRoute();
      setSelectedDepartment(deptId);
      setSelectedProject(proj.id);
      setSelectedConversationId(null);
      setOrgViewMode('chat');
      onSessionClick?.();
      void navigate('/organization');
      return;
    }
    prepareSplitViewForLeftNavigation();
    const leftPaneId = getActiveOrgSideBySideLeftPaneId();
    activateOrganizationRoute();
    setSelectedDepartment(deptId);
    setSelectedProject(proj.id);
    const result = leftPaneId
      ? openChat({ type: 'project_head', id: proj.id, createNew: true }, { paneConversationId: leftPaneId })
      : openChat({ type: 'project_head', id: proj.id, createNew: true });
    if (result.ok) {
      if (!leftPaneId || orgViewMode !== 'split') {
        setOrgViewMode('chat');
      }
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

  const getConversationRecency = useCallback(
    (conv: OrgConversation): number => {
      const extended = conv as OrgConversationWithRuntimeMeta;
      const openedAt = normalizeTimestampMs(recentChatOpenedAt[conv.id]);
      const convTs = normalizeTimestampMs(conv.timestamp);
      const updatedAt = normalizeTimestampMs(conv.updatedAt);
      const createdAt = normalizeTimestampMs(conv.createdAt);
      const modifyTime = normalizeTimestampMs(extended.modifyTime);
      const createTime = normalizeTimestampMs(extended.createTime);
      let latestMsgTs = 0;
      for (const msg of conv.messages) {
        const msgTs = normalizeTimestampMs(msg?.timestamp);
        if (msgTs > latestMsgTs) latestMsgTs = msgTs;
      }
      return Math.max(openedAt, convTs, updatedAt, createdAt, modifyTime, createTime, latestMsgTs);
    },
    [recentChatOpenedAt]
  );

  const getRecentChatContextBadge = useCallback(
    (conv: OrgConversation): string | undefined => {
      if (conv.projectId) {
        const proj = projects.find((p) => p.id === conv.projectId);
        if (proj?.name) return proj.name;
      }
      if (conv.teamId) {
        const team = allTeams.find((item) => item.id === conv.teamId);
        if (team?.name) return team.name;
      }
      if (conv.departmentId) {
        const dept = hierarchy.departments.find((d) => d.id === conv.departmentId);
        if (dept?.name) return dept.name;
      }
      if (conv.type === 'ceo_directive') {
        return t('org.recentChats.rootCeo', { defaultValue: 'Root CEO' });
      }
      return conv.targetAgentName || undefined;
    },
    [projects, allTeams, hierarchy.departments, t]
  );

  const handleSelectUnifiedRecentChat = useCallback(
    (item: UnifiedRecentChatItem) => {
      if (item.kind === 'org' && item.orgConversation) {
        handleSelectRecentChat(item.orgConversation);
        return;
      }
      recordRecentChatOpen(item.id);
      setSplitSiderScopeOverride(null);
      setActiveScope?.('workplace');
      onSessionClick?.();
      if (item.kind === 'team') {
        void navigate(`/team/${item.id}`);
        return;
      }
      void navigate(`/conversation/${item.id}`);
    },
    [handleSelectRecentChat, navigate, onSessionClick, recordRecentChatOpen, setActiveScope]
  );

  const toRowConversation = useCallback((item: UnifiedRecentChatItem): OrgConversation => {
    if (item.kind === 'org' && item.orgConversation) return item.orgConversation;
    return {
      id: item.id,
      title: item.title,
      type: item.kind === 'team' ? 'team_execution' : 'agent_direct',
      sourceNodeId: item.id,
      targetNodeId: item.id,
      timestamp: item.recencyMs,
      messages: [],
    };
  }, []);

  const unifiedRecentChats = useMemo(
    () =>
      buildUnifiedRecentChats({
        orgConversations: conversations,
        nativeTeams,
        normalConversations,
        isOrgConversationWorking: isConversationWorking,
        isTeamWorking: isNativeTeamWorking,
        isNormalConversationWorking,
        getOrgConversationRecency: getConversationRecency,
        getOrgConversationBadge: getRecentChatContextBadge,
        selectedOrgConversationId: selectedConversationId,
        isOrgChatViewActive: orgViewMode === 'chat',
        activeRoutePathname: location.pathname,
        openSplitPaneIds,
        recentChatOpenedAt,
        searchQuery,
        labels: {
          teamBadge: t('team.organization.team', { defaultValue: 'Team' }),
          chatBadge: t('org.dockedChat.openChatShort', { defaultValue: 'Chat' }),
          untitledChat: t('team.organization.newChat', { defaultValue: 'New chat' }),
        },
      }),
    [
      conversations,
      nativeTeams,
      normalConversations,
      isConversationWorking,
      isNativeTeamWorking,
      isNormalConversationWorking,
      getConversationRecency,
      getRecentChatContextBadge,
      selectedConversationId,
      orgViewMode,
      location.pathname,
      openSplitPaneIds,
      recentChatOpenedAt,
      searchQuery,
      t,
    ]
  );

  const workingRecentCount = useMemo(
    () => unifiedRecentChats.reduce((count, item) => count + (item.isWorking ? 1 : 0), 0),
    [unifiedRecentChats]
  );
  const visibleRecentLimit = useMemo(
    () => computeVisibleRecentChatLimit(unifiedRecentChats, RECENT_ORG_CHAT_LIMIT),
    [unifiedRecentChats]
  );
  const visibleRecentChats = useMemo(
    () => (showAllRecentChats ? unifiedRecentChats : unifiedRecentChats.slice(0, visibleRecentLimit)),
    [showAllRecentChats, unifiedRecentChats, visibleRecentLimit]
  );

  const sortedQuickLinks = useMemo(() => {
    type QuickLinkConfig = {
      id: QuickLinkId;
      cardKey: string;
      popoutRoute: string;
      label: string;
      tooltip: string;
      ariaLabel?: string;
      ariaPressed?: boolean;
      testId: string;
      active: boolean;
      accentClass?: string;
      icon: React.ReactNode;
      onOpenInline: () => void;
    };

    const items: QuickLinkConfig[] = [
      {
        id: 'home',
        cardKey: 'home',
        popoutRoute: '/organization?view=home',
        label: t('team.organization.home.title', { defaultValue: 'Home' }),
        tooltip: t('team.organization.home.title', { defaultValue: 'Home' }),
        testId: 'sider-org-home-btn',
        active: isHomeActive && !isPlanner2027Active,
        icon: <Home size={13} theme='outline' fill='currentColor' className='shrink-0' />,
        onOpenInline: () => {
          activateOrganizationRoute();
          navigateOrgHome({ level: 'home', tab: 'departments' });
          setOrgViewMode('home');
          onSessionClick?.();
          void navigate('/organization');
        },
      },
      {
        id: 'planner',
        cardKey: 'planner',
        popoutRoute: '/organization?tab=planner',
        label: t('ecosystem.nav.planner2027', { defaultValue: 'Planner 2027' }),
        tooltip: t('ecosystem.nav.planner2027Tooltip', {
          defaultValue: 'Planner 2027 — Today, Week, Month & Year Horizons',
        }),
        ariaLabel: t('ecosystem.nav.planner2027', { defaultValue: 'Planner 2027' }),
        ariaPressed: isPlanner2027Active,
        testId: 'sider-org-planner-2027-btn',
        active: isPlanner2027Active,
        icon: <Calendar size={13} theme='outline' fill='currentColor' className='shrink-0' />,
        onOpenInline: () => {
          activateOrganizationRoute();
          setOrgViewMode('home');
          onSessionClick?.();
          void navigate('/organization?tab=planner');
        },
      },
      {
        id: 'jarvis',
        cardKey: 'jarvis',
        popoutRoute: '/jarvis',
        label: t('conversation.chat.jarvis.mode', { defaultValue: 'Jarvis' }),
        tooltip: t('conversation.chat.jarvis.mode', { defaultValue: 'Jarvis' }),
        ariaLabel: t('conversation.chat.jarvis.mode', { defaultValue: 'Jarvis' }),
        ariaPressed: isJarvisActive,
        testId: 'sider-org-jarvis-btn',
        active: isJarvisActive,
        accentClass: styles.jarvisAccent,
        icon: <Voice size={13} theme='outline' fill='currentColor' className='shrink-0' />,
        onOpenInline: () => {
          setSplitSiderScopeOverride(null);
          onSessionClick?.();
          void navigate('/jarvis');
        },
      },
      {
        id: 'automation',
        cardKey: 'automation',
        popoutRoute: '/automation',
        label: t('team.organization.automationShort', { defaultValue: 'Automation' }),
        tooltip: t('team.organization.automation', { defaultValue: 'Automation' }),
        testId: 'sider-org-automation-btn',
        active: isAutomationsActive,
        icon: <Lightning size={13} theme='outline' fill='currentColor' className='shrink-0' />,
        onOpenInline: () => {
          activateOrganizationRoute();
          onSessionClick?.();
          void navigate('/automation');
        },
      },
      {
        id: 'email_routing',
        cardKey: 'email_routing',
        popoutRoute: '/email-routing',
        label: t('team.organization.emailRoutingShort', { defaultValue: 'Email Routing' }),
        tooltip: t('team.organization.emailRouting', { defaultValue: 'Email ↔ Department Routing' }),
        ariaLabel: t('team.organization.emailRouting', { defaultValue: 'Email ↔ Department Routing' }),
        ariaPressed: isEmailRoutingActive,
        testId: 'sider-org-email-routing-btn',
        active: isEmailRoutingActive,
        icon: <Mail size={13} theme='outline' fill='currentColor' className='shrink-0' />,
        onOpenInline: () => {
          activateOrganizationRoute();
          onSessionClick?.();
          void navigate('/email-routing');
        },
      },
      {
        id: 'canvas',
        cardKey: 'canvas',
        popoutRoute: '/organization?view=canvas',
        label: t('team.organization.commandCenter.nav.canvas', { defaultValue: 'Canvas' }),
        tooltip: t('team.organization.canvas', { defaultValue: 'Organization Canvas' }),
        ariaLabel: t('team.organization.canvas', { defaultValue: 'Organization Canvas' }),
        ariaPressed: isCanvasActive,
        testId: 'sider-org-canvas-btn',
        active: isCanvasActive,
        accentClass: styles.canvasAccent,
        icon: <NetworkTree size={13} theme='outline' fill='currentColor' className='shrink-0' />,
        onOpenInline: () => {
          activateOrganizationRoute();
          setOrgViewMode('canvas');
          setSelectedConversationId(null);
          clearOrgSelection();
          onSessionClick?.();
          void navigate('/organization');
        },
      },
      {
        id: 'digest',
        cardKey: 'digest',
        popoutRoute: '/today',
        label: t('today.shortTitle', { defaultValue: 'Digest' }),
        tooltip: t('today.navTitle', { defaultValue: 'Today — Morning Digest' }),
        testId: 'sider-org-digest-btn',
        active: isTodayActive,
        accentClass: styles.digestAccent,
        icon: <SunOne size={13} theme='outline' fill='currentColor' className='shrink-0' />,
        onOpenInline: () => {
          activateOrganizationRoute();
          onSessionClick?.();
          void navigate('/today');
        },
      },
      {
        id: 'costs',
        cardKey: 'costs',
        popoutRoute: '/costs',
        label: t('costs.shortTitle', { defaultValue: 'Costs' }),
        tooltip: t('costs.navTitle', { defaultValue: 'Costs & Budgets' }),
        testId: 'sider-org-costs-btn',
        active: isCostsActive,
        accentClass: styles.costsAccent,
        icon: <Wallet size={13} theme='outline' fill='currentColor' className='shrink-0' />,
        onOpenInline: () => {
          activateOrganizationRoute();
          onSessionClick?.();
          void navigate('/costs');
        },
      },
      {
        id: 'health',
        cardKey: 'health',
        popoutRoute: '/org-health',
        label: t('org.health.shortTitle', { defaultValue: 'Health' }),
        tooltip: t('team.organization.healthNavTitle', { defaultValue: 'Organization Health' }),
        ariaLabel: t('team.organization.healthNavTitle', { defaultValue: 'Organization Health' }),
        ariaPressed: isHealthActive,
        testId: 'sider-org-health-btn',
        active: isHealthActive,
        icon: <Shield size={13} theme='outline' fill='currentColor' className='shrink-0' />,
        onOpenInline: () => {
          activateOrganizationRoute();
          onSessionClick?.();
          void navigate('/org-health');
        },
      },
      {
        id: 'command_center',
        cardKey: 'command_center',
        popoutRoute: '/organization?view=command_center',
        label: t('org.popout.commandCenter', { defaultValue: 'Command Center' }),
        tooltip: t('org.popout.commandCenter', { defaultValue: 'Command Center' }),
        ariaLabel: t('org.popout.commandCenter', { defaultValue: 'Command Center' }),
        ariaPressed: isCommandCenterActive,
        testId: 'sider-org-command-center-btn',
        active: isCommandCenterActive,
        icon: <Checklist size={13} theme='outline' fill='currentColor' className='shrink-0' />,
        onOpenInline: () => {
          activateOrganizationRoute();
          setOrgViewMode('command_center');
          clearOrgSelection();
          onSessionClick?.();
          void navigate('/organization');
        },
      },
      {
        id: 'connected_accounts',
        cardKey: 'connected_accounts',
        popoutRoute: '/settings/tools?tab=accounts',
        label: t('org.popout.connectedAccounts', { defaultValue: 'Connected Accounts' }),
        tooltip: t('org.popout.connectedAccounts', { defaultValue: 'Connected Accounts' }),
        ariaLabel: t('org.popout.connectedAccounts', { defaultValue: 'Connected Accounts' }),
        ariaPressed: isConnectedAccountsActive,
        testId: 'sider-org-connected-accounts-btn',
        active: isConnectedAccountsActive,
        icon: <LinkCloud size={13} theme='outline' fill='currentColor' className='shrink-0' />,
        onOpenInline: () => {
          onSessionClick?.();
          void navigate('/settings/tools?tab=accounts');
        },
      },
      {
        id: 'social_browser',
        cardKey: 'social_browser',
        popoutRoute: '/social-browser',
        label: t('org.popout.socialBrowser', { defaultValue: 'Social Browser' }),
        tooltip: t('org.popout.socialBrowser', { defaultValue: 'Social Browser' }),
        ariaLabel: t('org.popout.socialBrowser', { defaultValue: 'Social Browser' }),
        ariaPressed: isSocialBrowserActive,
        testId: 'sider-org-social-browser-btn',
        active: isSocialBrowserActive,
        icon: <Browser size={13} theme='outline' fill='currentColor' className='shrink-0' />,
        onOpenInline: () => {
          activateOrganizationRoute();
          onSessionClick?.();
          void navigate('/social-browser');
        },
      },
    ];

    const byId = new Map(items.map((item) => [item.id, item]));
    const ordered: QuickLinkConfig[] = [];
    const included = new Set<QuickLinkId>();
    for (const placement of sidebarCards.cards) {
      if (placement.id === 'life' || !placement.visible) continue;
      const matched = byId.get(placement.id as QuickLinkId);
      if (matched) {
        ordered.push(matched);
        included.add(matched.id);
      }
    }
    for (const extraId of EXTRA_POPOUT_CARD_IDS) {
      if (!included.has(extraId)) {
        const matched = byId.get(extraId);
        if (matched) ordered.push(matched);
      }
    }
    if (ordered.length > 0) return ordered;

    return items.toSorted((a, b) => {
      const usageA = quickLinkUsage[a.id];
      const usageB = quickLinkUsage[b.id];
      const countDiff = (usageB?.count ?? 0) - (usageA?.count ?? 0);
      if (countDiff !== 0) return countDiff;
      const timeDiff = (usageB?.lastUsedAt ?? 0) - (usageA?.lastUsedAt ?? 0);
      if (timeDiff !== 0) return timeDiff;
      return QUICK_LINK_DEFAULT_ORDER.indexOf(a.id) - QUICK_LINK_DEFAULT_ORDER.indexOf(b.id);
    });
  }, [
    t,
    isHomeActive,
    isPlanner2027Active,
    isJarvisActive,
    isAutomationsActive,
    isEmailRoutingActive,
    isCanvasActive,
    isCommandCenterActive,
    isTodayActive,
    isCostsActive,
    isHealthActive,
    isConnectedAccountsActive,
    isSocialBrowserActive,
    quickLinkUsage,
    sidebarCards.cards,
    activateOrganizationRoute,
    setOrgViewMode,
    setSelectedConversationId,
    clearOrgSelection,
    onSessionClick,
    navigate,
  ]);

  const hiddenQuickLinkCount = Math.max(0, sortedQuickLinks.length - QUICK_LINK_TOP_COUNT);
  const visibleQuickLinks = showAllQuickLinks ? sortedQuickLinks : sortedQuickLinks.slice(0, QUICK_LINK_TOP_COUNT);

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
          content={t('ecosystem.lifeCard.title', { defaultValue: 'Life' })}
          position='right'
        >
          <SiderNavRow
            icon={<Heart size={16} theme='outline' fill='currentColor' />}
            label=''
            selected={isLifeActive || Boolean(popoutByKey.get('life'))}
            onClick={() => {
              onSessionClick?.();
              void openOrgCardPopout({
                cardKey: 'life',
                route: '/organization?view=life',
                title: t('ecosystem.lifeCard.title', { defaultValue: 'Life' }),
              });
            }}
          />
        </Tooltip>
        <Tooltip
          {...siderTooltipProps}
          content={t('team.organization.canvas', { defaultValue: 'Organization Canvas' })}
          position='right'
        >
          <SiderNavRow
            icon={<NetworkTree size={16} theme='outline' fill='currentColor' />}
            label=''
            selected={isCanvasActive || Boolean(popoutByKey.get('canvas'))}
            onClick={() => {
              onSessionClick?.();
              void openOrgCardPopout({
                cardKey: 'canvas',
                route: '/organization?view=canvas',
                title: t('team.organization.canvas', { defaultValue: 'Organization Canvas' }),
              });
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
            selected={isHomeActive || Boolean(popoutByKey.get('home'))}
            onClick={() => {
              onSessionClick?.();
              void openOrgCardPopout({
                cardKey: 'home',
                route: '/organization?view=home',
                title: t('team.organization.home.title', { defaultValue: 'Home' }),
              });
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
            selected={isAutomationsActive || Boolean(popoutByKey.get('automation'))}
            onClick={() => {
              onSessionClick?.();
              void openOrgCardPopout({
                cardKey: 'automation',
                route: '/automation',
                title: t('team.organization.automation', { defaultValue: 'Automation' }),
              });
            }}
          />
        </Tooltip>
        <Tooltip
          {...siderTooltipProps}
          content={t('team.organization.emailRouting', { defaultValue: 'Email ↔ Department Routing' })}
          position='right'
        >
          <SiderNavRow
            icon={<Mail size={16} theme='outline' fill='currentColor' />}
            label=''
            selected={isEmailRoutingActive || Boolean(popoutByKey.get('email_routing'))}
            onClick={() => {
              onSessionClick?.();
              void openOrgCardPopout({
                cardKey: 'email_routing',
                route: '/email-routing',
                title: t('team.organization.emailRouting', { defaultValue: 'Email Routing' }),
              });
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
            selected={isTodayActive || Boolean(popoutByKey.get('digest'))}
            onClick={() => {
              onSessionClick?.();
              void openOrgCardPopout({
                cardKey: 'digest',
                route: '/today',
                title: t('today.navTitle', { defaultValue: 'Today — Morning Digest' }),
              });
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
            selected={isCostsActive || Boolean(popoutByKey.get('costs'))}
            onClick={() => {
              onSessionClick?.();
              void openOrgCardPopout({
                cardKey: 'costs',
                route: '/costs',
                title: t('costs.navTitle', { defaultValue: 'Costs & Budgets' }),
              });
            }}
          />
        </Tooltip>
        <Tooltip
          {...siderTooltipProps}
          content={t('team.organization.healthNavTitle', { defaultValue: 'Organization Health' })}
          position='right'
        >
          <SiderNavRow
            icon={<Shield size={16} theme='outline' fill='currentColor' />}
            label=''
            selected={isHealthActive || Boolean(popoutByKey.get('health'))}
            onClick={() => {
              onSessionClick?.();
              void openOrgCardPopout({
                cardKey: 'health',
                route: '/org-health',
                title: t('team.organization.healthNavTitle', { defaultValue: 'Organization Health' }),
              });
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
            selected={isTasksActive || Boolean(popoutByKey.get('command_center'))}
            onClick={() => {
              onSessionClick?.();
              void openOrgCardPopout({
                cardKey: 'command_center',
                route: '/organization?view=command_center',
                title: t('org.popout.commandCenter', { defaultValue: 'Command Center' }),
              });
            }}
          />
        </Tooltip>
        <Popover
          trigger='click'
          position='right'
          popupVisible={collapsedRecentPopoverOpen}
          onVisibleChange={setCollapsedRecentPopoverOpen}
          title={t('org.recentChats.title', { defaultValue: 'Recent Chats' })}
          content={
            <div className='w-240px max-h-300px overflow-y-auto flex flex-col gap-2px'>
              {unifiedRecentChats.length === 0 ? (
                <div className='px-6px py-8px text-xs text-t-tertiary'>
                  {t('org.recentChats.empty', { defaultValue: 'No recent chats yet.' })}
                </div>
              ) : (
                unifiedRecentChats.slice(0, visibleRecentLimit).map((item) => {
                  const workingColor = ORG_THEME_PALETTE.working.borderColor;
                  return (
                    <Button
                      key={item.key}
                      type='text'
                      size='mini'
                      onClick={() => {
                        setCollapsedRecentPopoverOpen(false);
                        handleSelectUnifiedRecentChat(item);
                      }}
                      className={classNames(
                        '!w-full !h-auto !px-8px !py-6px flex flex-col items-start gap-2px text-left rounded-6px',
                        item.isSelected
                          ? 'bg-active text-t-primary'
                          : item.isWorking
                            ? 'bg-[rgba(16,185,129,0.08)] text-t-primary hover:bg-[rgba(16,185,129,0.12)]'
                            : 'text-t-primary hover:bg-hover'
                      )}
                    >
                      <span className='w-full flex items-center justify-between gap-6px'>
                        <span className='flex items-center gap-6px min-w-0 flex-1'>
                          {item.isWorking && (
                            <span
                              data-testid={`collapsed-recent-working-dot-${item.id}`}
                              className='size-6px rounded-full shrink-0 animate-pulse'
                              style={{
                                backgroundColor: workingColor,
                                boxShadow: `0 0 6px ${workingColor}`,
                              }}
                              title={t('team.organization.activity.working', { defaultValue: 'Working' })}
                            />
                          )}
                          <span className='truncate text-xs font-medium'>{item.title}</span>
                        </span>
                        {item.isWorking && (
                          <span className='text-11px font-medium shrink-0' style={{ color: workingColor }}>
                            {t('team.organization.activity.working', { defaultValue: 'Working' })}
                          </span>
                        )}
                      </span>
                      {item.badge && <span className='w-full truncate text-11px text-t-tertiary'>{item.badge}</span>}
                    </Button>
                  );
                })
              )}
            </div>
          }
        >
          <Tooltip
            {...siderTooltipProps}
            content={t('org.recentChats.title', { defaultValue: 'Recent Chats' })}
            position='right'
          >
            <div>
              <SiderNavRow
                icon={
                  <span className='relative inline-flex items-center justify-center'>
                    <History size={16} theme='outline' fill='currentColor' />
                    {workingRecentCount > 0 && (
                      <span
                        data-testid='collapsed-recent-history-working-dot'
                        className='absolute -top-2px -right-2px size-6px rounded-full animate-pulse'
                        style={{
                          backgroundColor: ORG_THEME_PALETTE.working.borderColor,
                          boxShadow: `0 0 6px ${ORG_THEME_PALETTE.working.borderColor}`,
                        }}
                      />
                    )}
                  </span>
                }
                label=''
                selected={collapsedRecentPopoverOpen}
                onClick={() => setCollapsedRecentPopoverOpen((open) => !open)}
              />
            </div>
          </Tooltip>
        </Popover>
      </div>
    );
  }

  return (
    <div
      data-testid='org-sider-scroll-container'
      className={classNames(
        organizationStyles.sidebar,
        styles.customScrollbar,
        'flex flex-col h-full min-h-0 overflow-y-auto custom-scrollbar'
      )}
    >
      {/* Top Controls: Root CEO -> Usage-Sorted Top-4 Quick Links -> Search & Filters */}
      <div className='shrink-0 px-10px pt-8px pb-2.5 flex flex-col border-b border-[var(--color-border-2)]'>
        {/* 1. Compact Root CEO Card & CEO Chats */}
        <div data-testid='org-sider-root-ceo' className='flex flex-col gap-4px'>
          <div className='flex items-center gap-6px'>
            <div className='flex-1 min-w-0'>
              <SiderCommandCard
                onNewChat={handleNewCeoChat}
                onOpenChat={handleOpenCeoChat}
                selected={orgViewMode === 'chat' && !selectedProjectId && !selectedTeamId && !selectedDepartmentId}
                endAction={
                  <Button
                    size='mini'
                    type='text'
                    className={classNames('!px-5px !h-22px shrink-0 text-xs', styles.commandCardAction)}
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
                icon={<Plus size={14} theme='outline' fill='currentColor' />}
                onClick={handleNewCeoChat}
                className={classNames('!size-28px !p-0 shrink-0', styles.commandAddBtn)}
              />
            </Tooltip>
          </div>
          {ceoConversations.length > 0 && (
            <div className='flex flex-col gap-2px'>
              <div data-testid='org-sider-ceo-chats' className='flex flex-col gap-1 [&>div]:px-6px [&>div]:py-2px'>
                {(showAllCeoChats ? ceoConversations : ceoConversations.slice(0, RECENT_CEO_CHAT_COUNT)).map((conv) => {
                  const isChatSelected = selectedConversationId === conv.id;
                  return (
                    <SiderChatRow
                      key={conv.id}
                      conversation={conv}
                      isSelected={isChatSelected}
                      relativeTime={formatChatTime(conv.timestamp)}
                      inlinePreview
                      onSelect={() => handleSelectRecentChat(conv)}
                      {...getChatRowProps(conv)}
                    />
                  );
                })}
              </div>
              {ceoConversations.length > RECENT_CEO_CHAT_COUNT && (
                <Button
                  type='text'
                  size='mini'
                  aria-expanded={showAllCeoChats}
                  onClick={() => setShowAllCeoChats((visible) => !visible)}
                  className={classNames(
                    styles.showAllChats,
                    'text-xs text-t-primary self-start !h-20px !px-4px !py-0 bg-transparent border-none cursor-pointer shrink-0 hover:bg-fill-2'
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
        </div>

        {/* 2. Primary Unified "Life" Ecosystem Card + Collapsible Secondary Views Strip */}
        <div className='mt-2 flex flex-col gap-2'>
          <div className='flex items-center gap-4px'>
            <Tooltip
              {...siderTooltipProps}
              content={`${t('ecosystem.lifeCard.sidebarTooltip', {
                defaultValue: 'Life — Health, Planners, Goals, YouTube, Departments & Projects in one screen',
              })} · ${t('org.popout.altClickHint', { defaultValue: 'Click to pop out · Alt+Click to open inline' })}`}
              position='right'
            >
              <Button
                type='text'
                size='small'
                data-testid='sider-org-life-card'
                aria-pressed={isLifeActive || Boolean(popoutByKey.get('life'))}
                onClick={(e) => {
                  e.stopPropagation();
                  onSessionClick?.();
                  if ((e as unknown as { altKey?: boolean })?.altKey) {
                    activateOrganizationRoute();
                    setOrgViewMode('life');
                    void navigate('/organization');
                    return;
                  }
                  void openOrgCardPopout({
                    cardKey: 'life',
                    route: '/organization?view=life',
                    title: t('ecosystem.lifeCard.title', { defaultValue: 'Life' }),
                  });
                }}
                className={classNames(
                  '!flex-1 !min-w-0 !h-36px !px-10px !py-6px flex items-center justify-between gap-8px rounded-8px border transition-colors',
                  isLifeActive || Boolean(popoutByKey.get('life'))
                    ? 'bg-active border-primary text-t-primary'
                    : 'bg-fill-1 border-[var(--color-border-2)] text-t-primary hover:bg-hover'
                )}
              >
                <span className='inline-flex items-center gap-8px min-w-0'>
                  <SunOne size={15} className='text-primary shrink-0' />
                  <span className='flex flex-col items-start min-w-0 leading-tight'>
                    <span className='text-xs font-semibold text-t-primary truncate'>
                      {t('ecosystem.lifeCard.title', { defaultValue: 'Life' })}
                    </span>
                    <span className='text-[10px] text-t-tertiary truncate'>
                      {t('ecosystem.lifeCard.sidebarSubtitle', { defaultValue: 'Health · Plans · Goals · Org' })}
                    </span>
                  </span>
                </span>
                <span className='inline-flex items-center gap-4px shrink-0'>
                  {popoutByKey.get('life') && (
                    <span
                      data-testid='sider-popout-status-life'
                      data-popout-status={popoutByKey.get('life')?.isMinimized ? 'minimized' : 'open'}
                      title={
                        popoutByKey.get('life')?.isMinimized
                          ? t('org.popout.windowMinimized', {
                              defaultValue: 'Pop-out window minimized — click to restore',
                            })
                          : t('org.popout.windowOpen', { defaultValue: 'Pop-out window open' })
                      }
                      className={classNames(
                        'inline-block size-7px rounded-full shrink-0',
                        popoutByKey.get('life')?.isMinimized ? 'bg-warning' : 'bg-success'
                      )}
                    />
                  )}
                  <Heart size={12} className='text-primary shrink-0 opacity-80' />
                </span>
              </Button>
            </Tooltip>

            <Tooltip
              {...siderTooltipProps}
              content={t('org.popout.openInline', { defaultValue: 'Open inline in main window' })}
              position='right'
            >
              <Button
                type='text'
                size='mini'
                data-testid='sider-org-life-inline-btn'
                aria-label={t('org.popout.openInline', { defaultValue: 'Open inline in main window' })}
                icon={<ApplicationOne size={13} />}
                className='!h-36px !w-26px !px-0 shrink-0 rounded-8px border border-[var(--color-border-2)] bg-fill-1 hover:bg-hover text-t-secondary hover:text-t-primary'
                onClick={(e) => {
                  e.stopPropagation();
                  activateOrganizationRoute();
                  setOrgViewMode('life');
                  onSessionClick?.();
                  void navigate('/organization');
                }}
              />
            </Tooltip>
          </div>

          <div
            className={classNames(
              'flex items-center justify-between gap-4px',
              showQuickLinks && sidebarCards.moreViewsExpanded && 'mb-1'
            )}
          >
            <Button
              type='text'
              size='mini'
              data-testid='sider-org-quick-links-more-toggle'
              aria-expanded={sidebarCards.moreViewsExpanded}
              aria-controls='org-sider-quick-links-grid'
              onClick={() => {
                const nextExpanded = !sidebarCards.moreViewsExpanded;
                applySidebarCommand({ op: 'toggle_more_views', expanded: nextExpanded });
                setShowAllQuickLinks(nextExpanded);
              }}
              className={classNames(
                styles.quickLinksToggle,
                '!h-20px !px-4px !py-0 inline-flex items-center gap-3px text-xs text-t-secondary hover:text-t-primary'
              )}
            >
              <span>
                {sidebarCards.moreViewsExpanded
                  ? t('ecosystem.lifeCard.hideMoreViews', { defaultValue: 'Hide more views' })
                  : t('ecosystem.lifeCard.moreViews', {
                      defaultValue: 'More views ({{count}})',
                      count: sortedQuickLinks.length,
                    })}
              </span>
              {sidebarCards.moreViewsExpanded ? (
                <Up size={11} theme='outline' fill='currentColor' />
              ) : (
                <Down size={11} theme='outline' fill='currentColor' />
              )}
            </Button>
            <Button
              type='text'
              size='mini'
              data-testid='sider-org-quick-links-toggle'
              aria-expanded={showQuickLinks}
              aria-controls='org-sider-quick-links-grid'
              onClick={() => setShowQuickLinks((visible) => !visible)}
              className={classNames(
                styles.quickLinksToggle,
                '!h-20px !px-4px !py-0 inline-flex items-center gap-3px text-xs text-t-secondary hover:text-t-primary'
              )}
            >
              <span>
                {showQuickLinks
                  ? t('team.organization.hideQuickLinks', { defaultValue: 'Hide cards' })
                  : t('team.organization.showQuickLinks', { defaultValue: 'Show cards' })}
              </span>
              {showQuickLinks ? (
                <Up size={11} theme='outline' fill='currentColor' />
              ) : (
                <Down size={11} theme='outline' fill='currentColor' />
              )}
            </Button>
          </div>
          {showQuickLinks && sidebarCards.moreViewsExpanded && (
            <div id='org-sider-quick-links-grid' className='grid grid-cols-2 gap-2'>
              {sortedQuickLinks.map((item) => {
                const popoutWin = popoutByKey.get(item.cardKey);
                return (
                  <Tooltip
                    key={item.id}
                    {...siderTooltipProps}
                    content={`${item.tooltip} · ${t('org.popout.altClickHint', {
                      defaultValue: 'Click to pop out · Alt+Click to open inline',
                    })}`}
                    position='top'
                  >
                    <Button
                      type='text'
                      size='mini'
                      data-testid={item.testId}
                      data-quick-link-id={item.id}
                      aria-label={item.ariaLabel}
                      aria-pressed={item.ariaPressed || Boolean(popoutWin)}
                      onClick={(e) => {
                        e.stopPropagation();
                        recordQuickLinkUse(item.id);
                        if ((e as unknown as { altKey?: boolean })?.altKey) {
                          item.onOpenInline();
                          return;
                        }
                        onSessionClick?.();
                        void openOrgCardPopout({
                          cardKey: item.cardKey,
                          route: item.popoutRoute,
                          title: item.tooltip || item.label,
                        }).then((res) => {
                          if (!res?.success) {
                            item.onOpenInline();
                          }
                        });
                      }}
                      className={classNames(
                        '!w-full !h-29px !min-h-29px !px-2 !py-1 flex items-center justify-start gap-1.5 relative min-w-0',
                        styles.quickLinkPill,
                        item.accentClass,
                        (item.active || Boolean(popoutWin)) && styles.quickLinkPillActive
                      )}
                    >
                      {item.icon}
                      <span className='text-xs leading-normal truncate whitespace-nowrap flex-1 text-left'>
                        {item.label}
                      </span>
                      {popoutWin && (
                        <span
                          data-testid={`sider-popout-status-${item.cardKey}`}
                          data-popout-status={popoutWin.isMinimized ? 'minimized' : 'open'}
                          title={
                            popoutWin.isMinimized
                              ? t('org.popout.windowMinimized', {
                                  defaultValue: 'Pop-out window minimized — click to restore',
                                })
                              : t('org.popout.windowOpen', { defaultValue: 'Pop-out window open' })
                          }
                          className={classNames(
                            'inline-block size-6px rounded-full shrink-0',
                            popoutWin.isMinimized ? 'bg-warning' : 'bg-success'
                          )}
                        />
                      )}
                    </Button>
                  </Tooltip>
                );
              })}
            </div>
          )}
        </div>

        {/* 3. Search and Filters (directly above Departments) */}
        <div data-testid='org-sider-search-filters' className='mt-3 flex flex-col gap-2.5'>
          <SiderSearchInput value={searchQuery} onChange={setSearchQuery} siderTooltipProps={siderTooltipProps} />
          <SiderFilterSegment
            activeFilter={activeFilter}
            onChange={setActiveFilter}
            options={filterOptions}
            siderTooltipProps={siderTooltipProps}
          />
        </div>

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
      </div>

      {/* Departments (content-sized, flows naturally with sidebar scroll) */}
      <div
        data-testid='org-sider-departments-scroll'
        className={classNames('shrink-0 pt-4px', showDepartments ? 'pb-6px' : 'pb-4px')}
      >
        <section
          data-testid='org-sider-departments'
          aria-label={t('team.organization.departments', { defaultValue: 'Departments' })}
        >
          <SiderSectionLabel
            label={t('team.organization.departments', { defaultValue: 'Departments' })}
            count={filteredDepartments.length}
            collapsed={!showDepartments}
            onToggle={() => toggleSection('departments')}
            action={
              <div className='flex items-center gap-2px'>
                <Tooltip
                  className={siderTooltipProps.className}
                  content={
                    showDepartments
                      ? t('team.organization.hideAllDepartments', { defaultValue: 'Hide all departments' })
                      : t('team.organization.showAllDepartments', { defaultValue: 'Show all departments' })
                  }
                  position='top'
                  unmountOnExit
                  popupHoverStay={false}
                  getPopupContainer={siderTooltipProps.getPopupContainer}
                >
                  <Button
                    size='mini'
                    type='text'
                    data-testid='org-sider-toggle-all-departments'
                    aria-label={
                      showDepartments
                        ? t('team.organization.hideAllDepartments', { defaultValue: 'Hide all departments' })
                        : t('team.organization.showAllDepartments', { defaultValue: 'Show all departments' })
                    }
                    aria-expanded={showDepartments}
                    aria-controls='org-sider-departments-list'
                    icon={
                      showDepartments ? (
                        <PreviewClose size={14} theme='outline' />
                      ) : (
                        <PreviewOpen size={14} theme='outline' />
                      )
                    }
                    className='!size-24px !p-0 text-t-secondary hover:text-primary'
                    onClick={() => toggleSection('departments')}
                  />
                </Tooltip>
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

          {showDepartments && (
            <div id='org-sider-departments-list' className='flex flex-col gap-4px px-10px mt-4px pb-4px'>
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
                        return (
                          c.title.toLowerCase().includes(query) || Boolean(c.summary?.toLowerCase().includes(query))
                        );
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
                          activateOrganizationRoute();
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
                          data-testid={`org-sider-dept-body-${dept.id}`}
                          className='flex flex-col gap-2px px-8px py-6px'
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
                                      label={t('team.organization.unassignedMembers', {
                                        defaultValue: 'Other members',
                                      })}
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
        </section>
      </div>

      {/* Collapsible Recent Chats (flows directly below Departments, no reserved gap) */}
      <section
        data-testid='org-sider-recent-chats'
        aria-label={t('org.recentChats.title', { defaultValue: 'Recent Chats' })}
        className='shrink-0 border-t border-[var(--color-border-2)] pt-4px pb-6px'
      >
        <SiderSectionLabel
          label={t('org.recentChats.title', { defaultValue: 'Recent Chats' })}
          count={unifiedRecentChats.length}
          collapsed={!showRecentChats}
          onToggle={() => toggleSection('recentChats')}
          action={
            workingRecentCount > 0 ? (
              <Button
                type='text'
                size='mini'
                data-testid='org-sider-recent-chats-working-badge'
                onClick={() => {
                  if (!showRecentChats) toggleSection('recentChats');
                }}
                className='!h-20px !px-5px !py-0 inline-flex items-center gap-4px rounded-full text-11px font-medium'
                style={{
                  color: ORG_THEME_PALETTE.working.borderColor,
                  backgroundColor: 'rgba(16,185,129,0.12)',
                }}
                title={`${workingRecentCount} ${t('team.organization.activity.working', { defaultValue: 'Working' })}`}
              >
                <span
                  className='size-6px rounded-full animate-pulse shrink-0'
                  style={{
                    backgroundColor: ORG_THEME_PALETTE.working.borderColor,
                    boxShadow: `0 0 6px ${ORG_THEME_PALETTE.working.borderColor}`,
                  }}
                />
                <span className='tabular-nums'>
                  {workingRecentCount} {t('team.organization.activity.working', { defaultValue: 'Working' })}
                </span>
              </Button>
            ) : undefined
          }
        />
        {showRecentChats && (
          <div
            data-testid='org-sider-recent-chats-scroll'
            className='flex flex-col gap-1 px-10px mt-2px [&>div]:px-6px [&>div]:py-3px'
          >
            {unifiedRecentChats.length === 0 ? (
              <div className='px-6px py-6px text-xs text-t-tertiary'>
                {t('org.recentChats.empty', { defaultValue: 'No recent chats yet.' })}
              </div>
            ) : (
              <>
                {visibleRecentChats.map((item) => {
                  const rowConv = toRowConversation(item);
                  const rowExtraProps =
                    item.kind === 'org' && item.orgConversation
                      ? getChatRowProps(item.orgConversation)
                      : {
                          isWorking: item.isWorking,
                          iconKind: item.kind === 'team' ? ('team' as const) : ('chat' as const),
                          previewOverride: item.preview ?? '',
                        };
                  return (
                    <SiderChatRow
                      key={item.key}
                      conversation={rowConv}
                      isSelected={item.isSelected}
                      relativeTime={formatChatTime(item.recencyMs)}
                      badge={item.badge}
                      onSelect={() => handleSelectUnifiedRecentChat(item)}
                      {...rowExtraProps}
                    />
                  );
                })}
                {unifiedRecentChats.length > visibleRecentLimit && (
                  <Button
                    type='text'
                    size='mini'
                    data-testid='org-sider-recent-chats-toggle-more'
                    aria-expanded={showAllRecentChats}
                    onClick={() => setShowAllRecentChats((visible) => !visible)}
                    className={classNames(
                      styles.showAllChats,
                      'text-xs text-t-primary self-start !h-20px !px-4px !py-0 bg-transparent border-none cursor-pointer shrink-0 hover:bg-fill-2'
                    )}
                  >
                    {showAllRecentChats
                      ? t('org.recentChats.showLess', { defaultValue: 'Show less' })
                      : t('org.recentChats.showMore', {
                          defaultValue: 'Show more ({{count}})',
                          count: unifiedRecentChats.length - visibleRecentLimit,
                        })}
                  </Button>
                )}
              </>
            )}
          </div>
        )}
      </section>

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
