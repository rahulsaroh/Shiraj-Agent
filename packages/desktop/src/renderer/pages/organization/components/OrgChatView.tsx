/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { type AdminRequest, isTeamConfigRetry, isTeamProposal, parseTeamAdmin } from '@/common/team/teamAdmin';
import { useTeamList } from '@renderer/pages/team/hooks/useTeamList';
import { applyCliPrompt, showAdmin } from '@renderer/pages/team/admin/showAdmin';
import { resolveLocaleKey } from '@/common/utils';
import AssistantSelectionArea from '@renderer/pages/guid/components/AssistantSelectionArea';
import {
  agentPermanentRuntime,
  assignedProjectTeam,
  newChatRuntime,
  isRootCeoConversation,
  resolveCeoWorkContext,
  resolveProjectHead,
} from '../utils/openOrgChat';
import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback, useSyncExternalStore } from 'react';
import { Button, Input, Message, Modal, Dropdown, Menu, Popover, Radio, Select, Tooltip } from '@arco-design/web-react';
import HandyMicButton from '@/renderer/components/chat/HandyMicButton';
import JarvisVoiceButton from '@/renderer/components/chat/JarvisVoiceButton';
import {
  Send,
  NetworkTree,
  Robot,
  FolderClose,
  Peoples,
  Plus,
  Close,
  Setting,
  Left,
  Right,
  Edit,
  BookOne,
  Copy,
  PlayOne,
  Refresh,
  Crown,
  SettingConfig,
  Browser,
  Search,
  FullScreen,
  OffScreen,
} from '@icon-park/react';
import { HeaderTools, UnifiedTeamHeader } from '@/renderer/pages/team/components/UnifiedTeamHeader';
import { AgentLogoIcon } from '@/renderer/components/agent/AgentBadge';
import { TEAM_MEMBER_PALETTE } from '@/renderer/pages/team/identity/teamMemberColors';
import TeamViewToggle from '@/renderer/pages/team/components/TeamViewToggle';
import type { TeamViewMode } from '@/renderer/pages/team/hooks/useTeamViewMode';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { ipcBridge } from '@/common';
import { hasRunningToolMessages, type ToolMessage } from '@/common/chat/normalizeToolCall';
import { stripTaskBreakdownPrompt } from '@/common/chat/slash/antigravityCommands';
import type { ChatFileRef } from '@/common/types/chatFile';
import { ResizableChatPane } from '@/renderer/hooks/ui/useResizableSplit';
import { continueNumberedList, useCompositionInput } from '@/renderer/hooks/chat/useCompositionInput';
import { OrgChatAttachments, OrgMessageContent, useOrgChatAttachments } from './teamChat/OrgMessageContent';
import { useConversationRuntimeView } from '@/renderer/pages/conversation/runtime/useConversationRuntimeView';
import {
  flushPendingConversations,
  getOrgStoreSnapshot,
  useOrgStore,
  type AutoApprovePermissionsMode,
} from '../store/useOrgStore';
import { useManagedAgentRuntimeCatalog } from '@/renderer/hooks/agent/useManagedAgents';
import {
  buildAgentRuntimeModelInfo,
  buildAgentRuntimeThoughtLevelOption,
} from '@/renderer/utils/model/agentRuntimeCatalog';
import { assistantRuntimeKey, isAionrsAssistant } from '@/common/types/agent/assistantTypes';
import { useConversationAssistants } from '@/renderer/pages/conversation/hooks/useConversationAssistants';
import { resolveAssistantName } from '@/renderer/utils/model/assistantDisplay';
import { estimateTurnTokenUsage, sumTokenUsages } from '@/common/chat/tokenUsage';
import type { TokenUsageData } from '@/common/config/storage';
import { recordTokenUsageTurn } from '@/common/costs';
import { SendBoxTokenEstimator, SessionCostBadge } from '@/renderer/components/costs';
import ContextUsageIndicator from '@/renderer/components/agent/ContextUsageIndicator';
import { useAutoCompaction } from '@/renderer/hooks/agent/useAutoCompaction';
import { useTokenOptimization } from '@/common/costs/optimization';
import MessageTokenUsage from '@/renderer/pages/conversation/Messages/components/MessageTokenUsage';
import { OrgCliSelector, OrgModelSelector } from './OrgModelSelector';
import ErrorCard from '@/renderer/components/chat/ErrorCard';
import { classifyChatError, isChatFailure } from '@/renderer/components/chat/chatError';
import {
  applyCliSwitch,
  runAgentTurn,
  mergeOrgToolFrame,
  buildAgentSystemContext,
  buildResumePromptWithContext,
  findLastSubstantiveUserMessage,
  isInterruptedErrorMessage,
  type OrgChatTarget,
} from '../utils/agentTurn';
import {
  buildDirectReportRoster,
  findDirectReportConversationId,
  type DirectReportEntry,
} from '../utils/directReports';
import { OrgMasterFolderModal } from './OrgMasterFolderModal';
import { OrgProposalCard, type StructureProposalData } from './OrgProposalCard';
import { OrgTeamChatHeader } from './teamChat/OrgTeamChatHeader';
import { OrgTeamConfigModal, TeamPageConfigModal } from '@/renderer/components/TeamConfigModal';
import { OrgMemberBoard } from './teamChat/OrgMemberBoard';
import { OrgTeamChatSlot } from './teamChat/OrgTeamChatSlot';
import {
  ChatHistoryButton,
  filterOrgConversationsForEntity,
  toChatHistoryItems,
  type EntityHistoryFilter,
} from './teamChat/history';
import { OrgParallelTeamModal, type ParallelTeamRosterMember } from './teamChat/OrgParallelTeamModal';
import { flattenTeams } from '../utils/orgCoherence';
import teamChatStyles from './teamChat/TeamChat.module.css';
import type { OrgTeamChatViewMode } from './teamChat/types';
import OrgEntityEditModal from './OrgEntityEditModal';
import { MemberKnowledgePanel } from '@/renderer/components/knowledge';
import { dispatchWorkspaceStateEvent, WORKSPACE_TOGGLE_EVENT } from '@/renderer/utils/workspace/workspaceEvents';
import { OrgChatRightSidebar } from '../rightSidebar/OrgChatRightSidebar';
import { handleUserAnswerAsk, type AskUserPayload } from '../store/orgAskUser';
import SlashCommandMenu, { type SlashCommandMenuItem } from '@/renderer/components/chat/SlashCommandMenu';
import { getFuzzyMatchIndices, useSlashCommandController } from '@/renderer/hooks/chat/useSlashCommandController';
import type { SlashCommandItem } from '@/common/chat/slash/types';
import { expandAntigravitySlashCommand, getAntigravitySlashCommands } from '@/common/chat/slash/antigravityCommands';
import {
  clearMemberRectifications,
  extractRectifications,
  removeMemberRectification,
  saveMemberRectifications,
} from '@/renderer/utils/memberRectificationMemory';

export type OrgPermissionOption = {
  option_id?: string;
  value?: string;
  name?: string;
  label?: string;
  kind?: string;
};

export type OrgPermissionRequest = {
  id: string;
  conversationId: string;
  callId: string;
  msgId: string;
  description: string;
  options: OrgPermissionOption[];
  respond: (optionId?: string) => Promise<void>;
  agentName?: string;
  toolName?: string;
};
import { useModelProviderList } from '@/renderer/hooks/agent/useModelProviderList';
import { computeAutoTitle } from '../utils/orgCoherence';
import { teamRoster } from '../utils/orgRoster';
import type {
  OrgConversation,
  OrgConversationMessage,
  OrgAgentModelConfig,
  OrgCreatedEntityRef,
  OrgAgentMember,
  OrgDepartmentNode,
} from '@/types/organization';

export interface OrgChatErrorPanelProps {
  error: string | null;
  onDismiss: () => void;
  onRetry?: () => void;
  count?: number;
}

export const OrgChatErrorPanel: React.FC<OrgChatErrorPanelProps> = ({ error, onDismiss, onRetry, count = 1 }) => {
  const { t } = useTranslation();
  if (!error) return null;
  return (
    <div role='alert' className='relative mx-24px mt-16px shrink-0'>
      <ErrorCard payload={error} onCopy={() => void navigator.clipboard.writeText(error)} onRetry={onRetry} />
      {count > 1 && (
        <div className='mt-4px text-xs font-medium text-danger'>{t('team.organization.errorRepeated', { count })}</div>
      )}
      <Button
        type='text'
        size='mini'
        className='!absolute end-8px top-8px !text-danger hover:!text-danger'
        aria-label={t('team.organization.dismiss', { defaultValue: 'Dismiss' })}
        onClick={onDismiss}
      >
        <Close size={12} theme='outline' />
      </Button>
    </div>
  );
};

function CeoTeamEditor({ proposal, onClose }: { proposal: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { teams, isLoading } = useTeamList('organization');
  const [selected, setSelected] = useState<string>();
  const team = teams.find((item) => item.id === selected);
  if (team) {
    return (
      <TeamPageConfigModal visible team={team} assistants={team.assistants} proposal={proposal} onClose={onClose} />
    );
  }
  return (
    <Modal visible title={t('team.configModal.openButtonTooltip')} footer={null} onCancel={onClose}>
      <div className='flex flex-col gap-2 max-h-60vh overflow-auto'>
        {teams.length === 0 && t(isLoading ? 'common.loading' : 'team.configModal.capacity.scope')}
        {teams.map((item) => (
          <Button key={item.id} onClick={() => setSelected(item.id)}>
            {item.name}
          </Button>
        ))}
      </div>
    </Modal>
  );
}

type OrgChatViewProps = {
  conversationId?: string;
  isSideBySidePane?: boolean;
  variant?: 'full' | 'docked';
  extraSystemContext?: string;
  onConversationCreated?: (conversationId: string) => void;
};

type ActiveChatTurn = {
  controller: AbortController;
  cancel?: () => Promise<void>;
  step: string;
  activityLines: string[];
  thoughtText: string;
  content: string;
  tools: ToolMessage[];
  tokenUsage?: TokenUsageData;
  contextLimit?: number;
};

// A turn can outlive its chat pane or the Organization route.
const activeChatTurns = new Map<string, ActiveChatTurn>();
const chatTurnListeners = new Set<() => void>();
const emptyToolMessages: ToolMessage[] = [];

function subscribeToChatTurns(listener: () => void) {
  chatTurnListeners.add(listener);
  return () => chatTurnListeners.delete(listener);
}

function publishChatTurn(threadId: string, turn?: ActiveChatTurn) {
  if (turn) activeChatTurns.set(threadId, turn);
  else activeChatTurns.delete(threadId);
  chatTurnListeners.forEach((listener) => listener());
}

const CEO_BOUND_SCOPE_STORAGE_KEY = 'aionui-ceo-bound-scope';

type CeoBoundScope = { kind: 'global' } | { kind: 'department'; id: string } | { kind: 'project'; id: string };

const readCeoBoundScope = (): CeoBoundScope => {
  if (typeof localStorage === 'undefined') {
    return { kind: 'global' };
  }
  try {
    const raw = localStorage.getItem(CEO_BOUND_SCOPE_STORAGE_KEY);
    if (!raw) return { kind: 'global' };
    const parsed = JSON.parse(raw) as Partial<CeoBoundScope>;
    if (parsed.kind === 'department' && typeof parsed.id === 'string' && parsed.id) {
      return { kind: 'department', id: parsed.id };
    }
    if (parsed.kind === 'project' && typeof parsed.id === 'string' && parsed.id) {
      return { kind: 'project', id: parsed.id };
    }
  } catch {
    // Ignore invalid storage data
  }
  return { kind: 'global' };
};

const writeCeoBoundScope = (scope: CeoBoundScope): void => {
  if (typeof localStorage === 'undefined') return;
  try {
    if (scope.kind === 'global') {
      localStorage.removeItem(CEO_BOUND_SCOPE_STORAGE_KEY);
    } else {
      localStorage.setItem(CEO_BOUND_SCOPE_STORAGE_KEY, JSON.stringify(scope));
    }
  } catch {
    // Ignore storage quota/availability errors
  }
};

const serializeCeoBoundScope = (scope: CeoBoundScope): string =>
  scope.kind === 'global' ? 'global' : `${scope.kind}:${scope.id}`;

const parseCeoBoundScope = (value: string): CeoBoundScope => {
  if (value.startsWith('department:')) {
    const id = value.slice('department:'.length);
    return id ? { kind: 'department', id } : { kind: 'global' };
  }
  if (value.startsWith('project:')) {
    const id = value.slice('project:'.length);
    return id ? { kind: 'project', id } : { kind: 'global' };
  }
  return { kind: 'global' };
};

export const OrgChatView: React.FC<OrgChatViewProps> = ({
  conversationId: conversationIdProp,
  isSideBySidePane = false,
  variant = 'full',
  extraSystemContext,
  onConversationCreated,
}) => {
  const isDocked = variant === 'docked';
  const effectiveSideBySide = isSideBySidePane || isDocked;
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const {
    hierarchy,
    refreshOrganizationData,
    projects: scopedProjects,
    organizationProjects,
    conversations: scopedConversations,
    organizationConversations,
    activeScope,
    selectedConversationId,
    selectedTeamId,
    members = [],
    openConversationIds = [],
    orgViewMode,
    setSelectedConversationId,
    setConversationWorking = () => {},
    setOrgViewMode,
    setSelectedDepartment,
    setSelectedTeam,
    setSelectedProject,
    addOrgConversation,
    addDepartment,
    addSubTeam,
    addOrgProject,
    upsertOrgProject,
    addTeamMember,
    updateNodeStatus,
    touchNodeActivity,
    updateAgentModel,
    updateAgentRuntime = () => {},
    updateMember = () => {},
    updateTeamMember = () => {},
    updateDepartment = async () => {},
    updateRootCeo,
    openDirectReportPane = () => ({ ok: false }),
    saveTeamCliDefaults,
    openProjectTeamChat,
    openDepartmentTeamChat,
    autoApprovePermissions = 'off',
    setAutoApprovePermissions = () => {},
    autoResumeOnError = false,
    setAutoResumeOnError = () => {},
    workingConversationIds = [],
  } = useOrgStore();
  const projects = organizationProjects ?? scopedProjects;
  const conversations = organizationConversations ?? scopedConversations;

  const [inputPrompt, setInputPrompt] = useState('');
  const pendingModelUpdates = useRef(new Set<string>());
  const [changingModelIds, setChangingModelIds] = useState<string[]>([]);
  const [isMasterModalOpen, setIsMasterModalOpen] = useState(false);
  const [teamProposal, setTeamProposal] = useState<string>();
  const [ceoProposal, setCeoProposal] = useState<string>();
  const [errorState, setErrorState] = useState<{ message: string; threadId: string } | null>(null);
  const [draftsByThreadId, setDraftsByThreadId] = useState<Record<string, string>>({});
  const [activeProposal, setActiveProposal] = useState<StructureProposalData | null>(null);
  const [activeAskLineup, setActiveAskLineup] = useState<AskUserPayload | null>(null);
  const [permissionQueue, setPermissionQueue] = useState<OrgPermissionRequest[]>([]);
  const [editingMember, setEditingMember] = useState<OrgAgentMember | null>(null);
  const [editingDepartment, setEditingDepartment] = useState<OrgDepartmentNode | null>(null);
  const [parallelLaunchTarget, setParallelLaunchTarget] = useState<'project' | 'department' | null>(null);
  const promptedNewProjectIdsRef = useRef<Set<string>>(new Set());
  const directShellRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [unifiedSearchOpen, setUnifiedSearchOpen] = useState(false);
  const [unifiedSearchQuery, setUnifiedSearchQuery] = useState('');
  const [knowledgeMember, setKnowledgeMember] = useState<OrgAgentMember | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const followChatScroll = useRef(true);
  const lastAskUserPayloadRef = useRef<AskUserPayload | null>(null);
  const autoResumeAttemptsRef = useRef<Record<string, number>>({});
  const autoResumeTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    const timers = autoResumeTimersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  const copyToClipboard = async (text: string, id: string) => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // ignore copy failure
    }
  };

  useEffect(() => {
    // Main-process events: structure proposals, ask_user payloads and ACP
    // permission requests brokered by the main execution engine.
    const unsub = ipcBridge.org.onOrgEvent((event) => {
      const payload = (event.payload ?? {}) as Record<string, unknown>;
      if (event.type === 'org.structureProposed') {
        setActiveProposal(payload as unknown as StructureProposalData);
      } else if (event.type === 'org.askUser') {
        const askPayload = payload as unknown as AskUserPayload;
        lastAskUserPayloadRef.current = askPayload;
        const members = askPayload.suggestedMembers || askPayload.members;
        if (askPayload.asked && members) {
          setActiveAskLineup(askPayload);
        }
      } else if (event.type === 'org.approvalRequested') {
        const requestId = String(payload.requestId ?? '');
        if (!requestId) return;
        const req: OrgPermissionRequest = {
          id: requestId,
          conversationId: String(payload.conversationId ?? ''),
          callId: String(payload.callId ?? ''),
          msgId: String(payload.msgId ?? ''),
          description: String(payload.description ?? 'Permission requested by agent'),
          options: (payload.options as OrgPermissionOption[]) || [],
          agentName: payload.agentName ? String(payload.agentName) : undefined,
          toolName: payload.toolName ? String(payload.toolName) : undefined,
          respond: async (optionId?: string) => {
            const denied =
              !optionId || optionId === 'deny' || optionId === 'proceed_never' || /deny|reject|decline/i.test(optionId);
            await ipcBridge.org.decideDirectivePermission({
              requestId,
              allowed: !denied,
              optionId: denied ? undefined : optionId,
            });
          },
        };
        setPermissionQueue((prev) => {
          if (prev.some((p) => p.id === req.id)) return prev;
          return [...prev, req];
        });
      }
    });
    return unsub;
  }, []);

  const activePermission = permissionQueue[0] || null;

  const handleResolvePermission = useCallback(
    async (optionId?: string) => {
      if (permissionQueue.length === 0) return;
      const currentReq = permissionQueue[0];
      setPermissionQueue((prev) => prev.slice(1));
      try {
        await currentReq.respond(optionId);
      } catch (err) {
        console.error('Failed to respond to permission request', err);
      }
    },
    [permissionQueue]
  );

  // Active conversation: explicit pane prop, selected from sidebar, or the latest Root CEO conversation
  const effectiveConversationId = conversationIdProp ?? selectedConversationId;
  const activeConversation = useMemo<OrgConversation | undefined>(() => {
    if (effectiveConversationId) {
      return conversations.find((c) => c.id === effectiveConversationId);
    }
    // Default to the newest Root CEO conversation if available
    const rootCeoAgentId = hierarchy.rootCeo.ceoAgent?.id;
    return conversations
      .filter((c) => isRootCeoConversation(c, rootCeoAgentId))
      .toSorted((a, b) => b.timestamp - a.timestamp)[0];
  }, [conversations, effectiveConversationId, hierarchy.rootCeo.ceoAgent?.id]);

  // Bound project if active conversation is targeted to a specific project
  const activeProject = useMemo(() => {
    if (!activeConversation?.projectId) return undefined;
    return projects.find((p) => p.id === activeConversation.projectId);
  }, [activeConversation?.projectId, projects]);

  const activeDept = useMemo(() => {
    if (activeProject) {
      return hierarchy.departments.find((d) => d.id === activeProject.departmentId);
    }
    if (activeConversation?.departmentId) {
      const byDeptId = hierarchy.departments.find((d) => d.id === activeConversation.departmentId);
      if (byDeptId) return byDeptId;
    }
    if (activeConversation?.targetNodeId && activeConversation.targetNodeId !== 'root-ceo') {
      const byTargetNode = hierarchy.departments.find((d) => d.id === activeConversation.targetNodeId);
      if (byTargetNode) return byTargetNode;
    }
    if (activeConversation?.targetAgentId) {
      return hierarchy.departments.find((d) => d.departmentCeoAgent?.id === activeConversation.targetAgentId);
    }
    return undefined;
  }, [
    activeProject,
    activeConversation?.departmentId,
    activeConversation?.targetNodeId,
    activeConversation?.targetAgentId,
    hierarchy.departments,
  ]);

  // Root CEO soft work-context link (department/project the run is handling)
  const ceoLinkedDept = useMemo(() => {
    const id = activeConversation?.linkedDepartmentId;
    return id ? hierarchy.departments.find((d) => d.id === id) : undefined;
  }, [activeConversation?.linkedDepartmentId, hierarchy.departments]);

  const ceoLinkedProject = useMemo(() => {
    const id = activeConversation?.linkedProjectId;
    return id ? projects.find((p) => p.id === id) : undefined;
  }, [activeConversation?.linkedProjectId, projects]);

  const updateCeoWorkLink = useCallback(
    (departmentId?: string, projectId?: string) => {
      if (!activeConversation) return;
      addOrgConversation({
        ...activeConversation,
        linkedDepartmentId: departmentId,
        linkedProjectId: projectId,
      });
    },
    [activeConversation, addOrgConversation]
  );

  // Specific agent target if this is a direct 1:1 chat
  const activeTargetAgent = useMemo<import('@/types/organization').OrgAgentMember | undefined>(() => {
    if (!activeConversation?.targetAgentId) return undefined;
    const targetId = activeConversation.targetAgentId;
    if (hierarchy.rootCeo.ceoAgent.id === targetId) return hierarchy.rootCeo.ceoAgent;
    if (hierarchy.rootCeo.chiefOfStaffAgent?.id === targetId) return hierarchy.rootCeo.chiefOfStaffAgent;
    for (const dept of hierarchy.departments) {
      if (dept.departmentCeoAgent.id === targetId) return dept.departmentCeoAgent;
      if (dept.pmAgent?.id === targetId) return dept.pmAgent;
      for (const team of dept.teams) {
        if (team.teamLeadAgent.id === targetId) return team.teamLeadAgent;
        if (team.hrCoordinatorAgent?.id === targetId) return team.hrCoordinatorAgent;
        const spec = team.specialistMembers.find((m) => m.id === targetId || m.canonicalAgentId === targetId);
        if (spec) return spec;
      }
    }
    return undefined;
  }, [activeConversation?.targetAgentId, hierarchy]);

  const activeTeam = useMemo(() => {
    if (activeProject) return undefined;
    if (effectiveSideBySide && activeConversation?.type === 'agent_direct') return undefined;
    if (selectedTeamId && !effectiveSideBySide) {
      for (const dept of hierarchy.departments) {
        const team = dept.teams.find((tm) => tm.id === selectedTeamId);
        if (team) return team;
      }
    }
    if (activeConversation?.teamId) {
      for (const dept of hierarchy.departments) {
        const team = dept.teams.find((tm) => tm.id === activeConversation.teamId);
        if (team) return team;
      }
    }
    if (activeTargetAgent) {
      for (const dept of hierarchy.departments) {
        for (const team of dept.teams) {
          if (
            team.teamLeadAgent.id === activeTargetAgent.id ||
            team.hrCoordinatorAgent?.id === activeTargetAgent.id ||
            team.specialistMembers.some(
              (m) => m.id === activeTargetAgent.id || m.canonicalAgentId === activeTargetAgent.id
            )
          ) {
            return team;
          }
        }
      }
    }
    return undefined;
  }, [
    selectedTeamId,
    effectiveSideBySide,
    activeConversation?.teamId,
    activeTargetAgent,
    activeProject,
    hierarchy.departments,
  ]);

  const handleSaveMember = useCallback(() => {
    setEditingMember(null);
  }, []);

  const activeProjectHead = useMemo(
    () => (activeProject ? resolveProjectHead(activeProject, hierarchy) : undefined),
    [activeProject, hierarchy]
  );

  const { providers, getAvailableModels, formatModelLabel } = useModelProviderList();

  const firstAvailableConfiguredModel = useMemo<OrgAgentModelConfig | undefined>(() => {
    for (const provider of providers ?? []) {
      const models = getAvailableModels(provider);
      if (models.length > 0) {
        return {
          providerId: provider.id,
          modelId: models[0],
          modelName: formatModelLabel ? formatModelLabel(provider, models[0]) : models[0],
        };
      }
    }
    return undefined;
  }, [providers, getAvailableModels, formatModelLabel]);

  const currentTargetAgent =
    activeTargetAgent ||
    activeProjectHead ||
    activeTeam?.teamLeadAgent ||
    activeDept?.departmentCeoAgent ||
    hierarchy.rootCeo.ceoAgent;

  const currentAgentModel: OrgAgentModelConfig | undefined = useMemo(() => {
    // 0. Explicit model on active project
    if (activeProject?.model?.modelId) {
      return activeProject.model;
    }

    // 1. Explicit model on current target agent (skip stale hardcoded seed — Step 1e)
    if (currentTargetAgent.model?.modelId && currentTargetAgent.model.modelId !== 'claude-3-7-sonnet') {
      return currentTargetAgent.model;
    }

    // 2. Custom or assigned model on Root CEO (skip stale hardcoded seed — Step 1e)
    if (hierarchy.rootCeo.ceoAgent.model?.modelId && hierarchy.rootCeo.ceoAgent.model.modelId !== 'claude-3-7-sonnet') {
      return hierarchy.rootCeo.ceoAgent.model;
    }

    // 3. First available model from user's configured providers
    if (firstAvailableConfiguredModel) {
      return firstAvailableConfiguredModel;
    }

    // 4. No model configured — return undefined so the UI can show a prompt
    return undefined;
  }, [activeProject, currentTargetAgent, hierarchy.rootCeo.ceoAgent.model, firstAvailableConfiguredModel]);

  const activeWorkspacePaths = useMemo(() => {
    const assignedPaths = activeProject?.workspacePaths?.length
      ? activeProject.workspacePaths
      : activeTeam?.workspacePaths?.length
        ? activeTeam.workspacePaths
        : [];
    const legacyPath =
      activeProject?.workspacePath ||
      activeProject?.path ||
      activeTargetAgent?.workspacePath ||
      activeTeam?.workspacePath;
    return [...new Set((assignedPaths.length > 0 ? assignedPaths : legacyPath ? [legacyPath] : []).filter(Boolean))];
  }, [activeProject, activeTargetAgent, activeTeam]);

  const activeWorkspacePath = useMemo(() => {
    const isDeptHeadChat = Boolean(
      !activeProject && !activeTeam && activeDept && activeDept.departmentCeoAgent?.id === activeTargetAgent?.id
    );
    const raw = isDeptHeadChat
      ? activeDept?.workspacePath || activeWorkspacePaths[0] || hierarchy.rootCeo.workspacePath
      : activeWorkspacePaths.length > 1
        ? hierarchy.rootCeo.workspacePath || activeWorkspacePaths[0]
        : activeWorkspacePaths[0] || activeDept?.workspacePath || hierarchy.rootCeo.workspacePath;
    return raw && raw !== 'workspace' ? raw : null;
  }, [
    activeProject,
    activeTeam,
    activeDept,
    activeTargetAgent?.id,
    activeWorkspacePaths,
    hierarchy.rootCeo.workspacePath,
  ]);

  // Unified target for the active thread. Every send goes through runAgentTurn
  // with this target; the CEO is just another target type.
  const activeChatTarget = useMemo<OrgChatTarget>(() => {
    const rootCeoId = hierarchy.rootCeo.ceoAgent.id;
    if (!activeConversation) return { type: 'ceo', id: rootCeoId };
    if (activeConversation.targetAgentId === rootCeoId || activeConversation.targetNodeId === 'root-ceo') {
      return { type: 'ceo', id: rootCeoId };
    }
    if (activeConversation.projectId) {
      return { type: 'project_head', id: activeConversation.projectId };
    }
    if (activeDept && activeConversation.targetAgentId === activeDept.departmentCeoAgent.id) {
      return { type: 'department_head', id: activeDept.id };
    }
    return { type: 'member', id: currentTargetAgent.id };
  }, [activeConversation, activeDept, currentTargetAgent.id, hierarchy.rootCeo.ceoAgent.id]);

  const [ceoBoundScope, setCeoBoundScopeState] = useState<CeoBoundScope>(() => readCeoBoundScope());
  const setCeoBoundScope = useCallback((next: CeoBoundScope) => {
    setCeoBoundScopeState(next);
    writeCeoBoundScope(next);
  }, []);

  const ceoBoundProject = useMemo(
    () => (ceoBoundScope.kind === 'project' ? projects.find((p) => p.id === ceoBoundScope.id) : undefined),
    [ceoBoundScope, projects]
  );

  const ceoBoundDepartment = useMemo(() => {
    if (ceoBoundScope.kind === 'department') {
      return hierarchy.departments.find((d) => d.id === ceoBoundScope.id);
    }
    if (ceoBoundProject?.departmentId) {
      return hierarchy.departments.find((d) => d.id === ceoBoundProject.departmentId);
    }
    return undefined;
  }, [ceoBoundScope, ceoBoundProject, hierarchy.departments]);

  const effectiveCeoScopeValue = useMemo(() => {
    if (ceoBoundScope.kind === 'project' && ceoBoundProject) return serializeCeoBoundScope(ceoBoundScope);
    if (ceoBoundScope.kind === 'department' && ceoBoundDepartment) return serializeCeoBoundScope(ceoBoundScope);
    return 'global';
  }, [ceoBoundScope, ceoBoundProject, ceoBoundDepartment]);

  const ceoBoundWorkspacePath = useMemo(() => {
    if (ceoBoundProject) {
      return ceoBoundProject.workspacePath || ceoBoundProject.path || ceoBoundDepartment?.workspacePath || null;
    }
    if (ceoBoundDepartment) {
      return ceoBoundDepartment.workspacePath || null;
    }
    return null;
  }, [ceoBoundProject, ceoBoundDepartment]);

  const isCeoChat = activeChatTarget.type === 'ceo';

  // Direct-report roster for the active head chat (CEO → department heads,
  // department head → team heads). Pure derivation: rendering the roster never
  // starts an agent session.
  const directReportRoster = useMemo(() => {
    if (!activeProject) return buildDirectReportRoster(hierarchy, activeChatTarget);
    const teams = flattenTeams(activeDept?.teams ?? []);
    const assigned = new Set(activeProject.teamIds ?? []);
    const pool = [...teams.flatMap((team) => [team.teamLeadAgent, ...teamRoster(team)]), ...members];
    const roster = new Map<string, DirectReportEntry>();
    const add = (agent: OrgAgentMember) => {
      if (
        agent.id === currentTargetAgent.id ||
        (agent.canonicalAgentId && agent.canonicalAgentId === currentTargetAgent.canonicalAgentId)
      )
        return;
      roster.set(agent.id, {
        nodeId: agent.id,
        nodeName: activeProject.name,
        agent,
        status: agent.status,
        lastActiveAt: agent.lastActiveAt,
        target: { type: 'member', id: agent.id },
      });
    };
    for (const team of teams)
      if (assigned.has(team.id)) {
        add(team.teamLeadAgent);
        teamRoster(team).forEach(add);
      }
    for (const id of activeProject.memberIds ?? []) {
      const member = pool.find((m) => m.id === id || m.canonicalAgentId === id);
      if (member) add(member);
    }
    return { entries: [...roster.values()] };
  }, [activeProject, activeDept, hierarchy, activeChatTarget, currentTargetAgent, members]);

  const viewKey = activeConversation?.id ?? currentTargetAgent.id;
  const [directView, setDirectView] = useState<{
    key: string;
    mode: TeamViewMode;
    memberId: string;
    mounted: string[];
  }>();
  const reports = directReportRoster?.entries ?? [];
  const savedView = directView?.key === viewKey ? directView : undefined;
  const directMode = savedView?.mode === 'parallel' && !reports.length ? 'single' : (savedView?.mode ?? 'single');
  const focusedMember = reports.find((entry) => entry.agent.id === savedView?.memberId)?.agent ?? currentTargetAgent;
  const focusedId = focusedMember.id;
  const directColumns = useRef<Record<string, HTMLDivElement | null>>({});
  // Keep visited composers mounted across view changes so drafts and attachments survive.
  const changeDirectView = (mode: TeamViewMode, memberId = focusedId) => {
    const visible = mode === 'parallel' ? reports.map((entry) => entry.agent.id) : [memberId];
    setDirectView({ key: viewKey, mode, memberId, mounted: [...new Set([...(savedView?.mounted ?? []), ...visible])] });
  };
  const selectColumn = (id: string) => {
    if (directMode === 'parallel' && id !== focusedId) changeDirectView('parallel', id);
  };
  const focusColumn = (id: string) => {
    const nextMode = directMode === 'board' ? 'single' : directMode;
    changeDirectView(nextMode, id);
    if (nextMode === 'parallel' || nextMode === 'active')
      directColumns.current[id]?.scrollIntoView?.({ inline: 'nearest', block: 'nearest', behavior: 'smooth' });
  };

  const directReportOpenNodeIds = useMemo(() => {
    if (!directReportRoster) return [];
    return directReportRoster.entries
      .filter((entry) => {
        const convId = findDirectReportConversationId(conversations, entry.agent.id);
        return convId !== null && openConversationIds.includes(convId);
      })
      .map((entry) => entry.nodeId);
  }, [directReportRoster, conversations, openConversationIds]);

  const teamMembers = useMemo<OrgAgentMember[]>(() => {
    if (!activeTeam) return [];
    const members = [{ ...activeTeam.teamLeadAgent, role: activeTeam.teamLeadAgent.role || 'lead' }];
    if (activeTeam.hrCoordinatorAgent) {
      members.push({ ...activeTeam.hrCoordinatorAgent, role: activeTeam.hrCoordinatorAgent.role || 'hr' });
    }
    const seenIds = new Set(members.map((member) => member.id));
    for (const member of teamRoster(activeTeam)) {
      if (!seenIds.has(member.id)) {
        members.push({ ...member, role: member.role || 'specialist' });
        seenIds.add(member.id);
      }
    }
    return members;
  }, [activeTeam]);

  const [teamViewMode, setTeamViewModeState] = useState<OrgTeamChatViewMode>('active');
  const [activeMemberId, setActiveMemberId] = useState<string>('');
  const [executingMemberIds, setExecutingMemberIds] = useState<Record<string, boolean>>({});
  const [memberLiveSteps, setMemberLiveSteps] = useState<Record<string, string | null>>({});
  const [memberStreaming, setMemberStreaming] = useState<Record<string, string>>({});
  const [memberLiveTools, setMemberLiveTools] = useState<Record<string, ToolMessage[]>>({});

  const teamScrollContainerRef = useRef<HTMLDivElement>(null);
  const memberSlotRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const orgTeamViewModeStorageKey = activeTeam
    ? activeConversation?.id
      ? `org-team-view-mode-${activeTeam.id}-${activeConversation.id}`
      : `org-team-view-mode-${activeTeam.id}`
    : null;

  useEffect(() => {
    if (!activeTeam) return;
    if (teamMembers.length <= 1) {
      setTeamViewModeState('single');
      return;
    }
    try {
      const stored = orgTeamViewModeStorageKey ? localStorage.getItem(orgTeamViewModeStorageKey) : null;
      if (stored === 'parallel' || stored === 'active' || stored === 'single' || stored === 'board') {
        setTeamViewModeState(stored);
      } else {
        setTeamViewModeState('active');
      }
    } catch {
      setTeamViewModeState('active');
    }
  }, [activeTeam?.id, orgTeamViewModeStorageKey, teamMembers.length]);

  const setTeamViewMode = useCallback(
    (mode: OrgTeamChatViewMode) => {
      setTeamViewModeState(mode);
      if (orgTeamViewModeStorageKey) {
        try {
          localStorage.setItem(orgTeamViewModeStorageKey, mode);
        } catch {}
      }
    },
    [orgTeamViewModeStorageKey]
  );

  const memberSelectionContextRef = useRef('');
  useEffect(() => {
    const context = `${activeTeam?.id}:${activeConversation?.id}:${activeTargetAgent?.id}`;
    const contextChanged = memberSelectionContextRef.current !== context;
    memberSelectionContextRef.current = context;
    setActiveMemberId((previous) => {
      if (
        (contextChanged || !teamMembers.some((m) => m.id === previous)) &&
        activeTargetAgent &&
        teamMembers.some((m) => m.id === activeTargetAgent.id)
      ) {
        return activeTargetAgent.id;
      }
      return teamMembers.some((m) => m.id === previous) ? previous : teamMembers[0]?.id || '';
    });
  }, [activeTeam?.id, activeConversation?.id, activeTargetAgent?.id, teamMembers]);

  const activeMemberIdx = teamMembers.findIndex((m) => m.id === activeMemberId);
  const currentMember = teamMembers[activeMemberIdx] || teamMembers[0];
  const hasPrev = teamMembers.length > 1 && activeMemberIdx > 0;
  const hasNext = teamMembers.length > 1 && activeMemberIdx < teamMembers.length - 1;

  const scrollToPrev = useCallback(() => {
    if (activeMemberIdx > 0) {
      setActiveMemberId(teamMembers[activeMemberIdx - 1].id);
    }
  }, [activeMemberIdx, teamMembers]);

  const scrollToNext = useCallback(() => {
    if (activeMemberIdx < teamMembers.length - 1) {
      setActiveMemberId(teamMembers[activeMemberIdx + 1].id);
    }
  }, [activeMemberIdx, teamMembers]);

  const [canScrollParallelLeft, setCanScrollParallelLeft] = useState(false);
  const [canScrollParallelRight, setCanScrollParallelRight] = useState(false);

  const checkParallelScroll = useCallback(() => {
    const el = teamScrollContainerRef.current;
    if (!el) return;
    const { scrollLeft, scrollWidth, clientWidth } = el;
    setCanScrollParallelLeft(scrollLeft > 10);
    setCanScrollParallelRight(scrollLeft + clientWidth < scrollWidth - 10);
  }, []);

  const scrollParallel = useCallback((direction: 'left' | 'right') => {
    const el = teamScrollContainerRef.current;
    if (!el) return;
    const slotWidth = 380;
    el.scrollBy({
      left: direction === 'left' ? -slotWidth : slotWidth,
      behavior: 'smooth',
    });
  }, []);

  useEffect(() => {
    if (teamViewMode !== 'parallel' && teamViewMode !== 'active') return;
    const el = teamScrollContainerRef.current;
    if (!el) return;
    checkParallelScroll();
    el.addEventListener('scroll', checkParallelScroll, { passive: true });
    window.addEventListener('resize', checkParallelScroll);
    return () => {
      el.removeEventListener('scroll', checkParallelScroll);
      window.removeEventListener('resize', checkParallelScroll);
    };
  }, [teamViewMode, teamMembers.length, checkParallelScroll]);

  useEffect(() => {
    if (!activeTeam || teamMembers.length <= 1) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        if (teamViewMode === 'single') {
          scrollToPrev();
        } else {
          scrollParallel('left');
        }
      } else if (e.altKey && e.key === 'ArrowRight') {
        e.preventDefault();
        if (teamViewMode === 'single') {
          scrollToNext();
        } else {
          scrollParallel('right');
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeTeam, teamMembers.length, teamViewMode, scrollToPrev, scrollToNext, scrollParallel]);

  const handleSelectMemberTab = useCallback(
    (memberId: string) => {
      setActiveMemberId(memberId);
      if (teamViewMode === 'board') setTeamViewMode('single');
      if (teamViewMode === 'parallel' || teamViewMode === 'active') {
        memberSlotRefs.current[memberId]?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
      }
    },
    [teamViewMode, setTeamViewMode]
  );

  const getMemberConversation = useCallback(
    (member: OrgAgentMember): OrgConversation => {
      if (
        activeConversation &&
        activeConversation.type === 'agent_direct' &&
        activeConversation.targetAgentId === member.id
      ) {
        return activeConversation;
      }

      if (!activeTeam && !activeProject) {
        const existingId = findDirectReportConversationId(conversations, member.id);
        const existing = conversations.find((chat) => chat.id === existingId);
        if (existing) return existing;
        const department = hierarchy.departments.find((dept) => dept.departmentCeoAgent?.id === member.id);
        const ownerTeam =
          activeDept &&
          flattenTeams(activeDept.teams).find(
            (team) => team.teamLeadAgent.id === member.id || teamRoster(team).some((m) => m.id === member.id)
          );
        return {
          id: `conv-direct-${activeScope}-${member.id}`,
          title: member.name,
          type: 'agent_direct',
          sourceNodeId: ownerTeam?.id ?? department?.id ?? activeDept?.id ?? member.id,
          targetNodeId: department?.id ?? member.id,
          departmentId: department?.id ?? activeDept?.id,
          teamId: ownerTeam?.id,
          targetAgentId: member.id,
          targetRole: member.role,
          targetAgentName: member.name,
          targetAgentModel: member.model,
          timestamp: Date.now(),
          summary: '',
          messages: [],
        };
      }

      if (activeConversation && activeConversation.type === 'team_execution') {
        if (activeTeam && member.id === activeTeam.teamLeadAgent.id) {
          return activeConversation;
        }
        const sessionScopedId = `conv-${activeConversation.id}-${member.id}`;
        const sessionConv = conversations.find((c) => c.id === sessionScopedId);
        if (sessionConv) return sessionConv;

        return {
          id: sessionScopedId,
          title: `${member.name} - Chat`,
          type: 'agent_direct',
          sourceNodeId: activeTeam?.id || 'root-ceo',
          targetNodeId: member.id,
          teamId: activeTeam?.id,
          projectId: activeConversation.projectId,
          targetAgentId: member.id,
          targetRole: member.role,
          targetAgentName: member.name,
          targetAgentModel: member.model,
          timestamp: Date.now(),
          summary: '',
          messages: [],
        };
      }

      const match = conversations.find(
        (c) =>
          c.targetAgentId === member.id &&
          (activeProject ? c.projectId === activeProject.id : true) &&
          (activeTeam ? c.teamId === activeTeam.id || c.sourceNodeId === activeTeam.id : true)
      );
      if (match) return match;

      return {
        id: `conv-${activeTeam?.id || activeProject?.id || 'team'}-${member.id}`,
        title: `${member.name} - Chat`,
        type: 'agent_direct',
        sourceNodeId: activeTeam?.id || activeProject?.id || 'root-ceo',
        targetNodeId: member.id,
        teamId: activeTeam?.id,
        projectId: activeProject?.id,
        targetAgentId: member.id,
        targetRole: member.role,
        targetAgentName: member.name,
        targetAgentModel: member.model,
        timestamp: Date.now(),
        summary: '',
        messages: [],
      };
    },
    [activeConversation, conversations, activeTeam, activeProject, activeDept, hierarchy.departments, activeScope]
  );

  const handleSendMemberMessage = useCallback(
    async (member: OrgAgentMember, promptText: string, files: ChatFileRef[] = []) => {
      const prompt = promptText.trim();
      if ((!prompt && !files.length) || executingMemberIds[member.id] || pendingModelUpdates.current.has(member.id))
        return;

      const admin = !files.length && parseTeamAdmin(prompt);
      if (admin) {
        const id = activeTeam?.backendTeamId || activeProject?.backendTeamId;
        const limited = member.id !== activeTeam?.teamLeadAgent.id || admin.self;
        if (!limited && admin.teamEditor) {
          const last = getMemberConversation(member).messages.findLast(
            (m) => m.role === 'assistant' && isTeamProposal(m.content)
          );
          setTeamProposal((admin.teamEditor === 'retry' ? last?.content : admin.proposal) ?? '');
          return;
        }
        await showAdmin(
          t,
          id && (!limited || member.backendSlotId) ? [id] : [],
          admin,
          true,
          limited ? member.backendSlotId : undefined
        );
        return;
      }
      const conv = getMemberConversation(member);
      setExecutingMemberIds((prev) => ({ ...prev, [member.id]: true }));
      setConversationWorking(conv.id, true);
      setMemberLiveSteps((prev) => ({
        ...prev,
        [member.id]: t('team.organization.startingAgent', {
          defaultValue: 'Starting {{agent}}...',
          agent: member.name,
        }),
      }));
      setMemberStreaming((prev) => ({ ...prev, [member.id]: '' }));
      setMemberLiveTools((prev) => ({ ...prev, [member.id]: [] }));
      updateNodeStatus(member.id, 'working');
      const turnStartedAt = Date.now();

      const userMessage: OrgConversationMessage = {
        id: `msg-${Date.now()}-u`,
        sender: 'User',
        role: 'user',
        content: prompt,
        ...(files.length ? { files } : {}),
        timestamp: Date.now(),
      };

      const cleanMessages = conv.messages || [];
      const updatedMessages = [...cleanMessages, userMessage];
      const interimConversation: OrgConversation = {
        ...conv,
        messages: updatedMessages,
        timestamp: Date.now(),
      };
      addOrgConversation(interimConversation);

      const resolvedModel =
        member.model && member.model.modelId !== 'claude-3-7-sonnet' ? member.model : firstAvailableConfiguredModel;

      const targetAgent: OrgAgentMember = {
        ...member,
        model: resolvedModel || member.model,
        assistant_backend:
          member.assistant_backend === 'acp' && (!resolvedModel || resolvedModel.modelId !== 'claude-3-7-sonnet')
            ? 'aionrs'
            : member.assistant_backend || 'aionrs',
      };

      const reportDept =
        !activeProject && !activeTeam ? hierarchy.departments.find((d) => d.id === conv.departmentId) : undefined;
      const activeWorkspace =
        reportDept?.workspacePath ||
        activeWorkspacePath ||
        activeProject?.workspacePath ||
        activeProject?.path ||
        activeTeam?.workspacePath ||
        targetAgent.workspacePath ||
        hierarchy.rootCeo.workspacePath ||
        'workspace';

      const baseSystemContext = buildAgentSystemContext({
        agent: targetAgent,
        projectName: activeProject?.name,
        projectGoal: activeProject?.goal || activeProject?.description,
        workspacePath: activeWorkspace,
        workspacePaths: reportDept ? [activeWorkspace] : activeWorkspacePaths,
        departmentName: reportDept?.name ?? activeDept?.name,
        departmentId: reportDept?.id ?? activeDept?.id,
        roleLabel: targetAgent.title || targetAgent.role,
      });
      const systemContext = extraSystemContext?.trim()
        ? `${baseSystemContext}\n\n${extraSystemContext.trim()}`
        : baseSystemContext;

      let accumulatedText = '';
      let finalSynthesis = '';
      let capturedToolMessages: ToolMessage[] = [];
      let capturedDurationMs: number | undefined;
      let lastMemberBackendConvId: string | undefined = conv.backendConversationId;
      const memberTarget: OrgChatTarget =
        reportDept?.departmentCeoAgent?.id === member.id
          ? { type: 'department_head', id: reportDept.id }
          : { type: 'member', id: member.id };
      const memberAbortController = new AbortController();

      try {
        const { events } = runAgentTurn({
          hierarchy,
          projects,
          threadId: interimConversation.id,
          target: memberTarget,
          userText: prompt,
          files,
          agent: targetAgent,
          workspacePath: activeWorkspace,
          systemContext,
          conversation: interimConversation,
          userMessageId: userMessage.id,
          isCeo: false,
          onNodeStatusUpdate: updateNodeStatus,
          signal: memberAbortController.signal,
        });

        for await (const event of events) {
          switch (event.type) {
            case 'step':
              if (event.data.step) {
                const stepStr = `${event.data.step.from} -> ${event.data.step.to}: ${event.data.step.message}`;
                setMemberLiveSteps((prev) => ({ ...prev, [member.id]: stepStr }));
              } else if (event.data.text) {
                setMemberLiveSteps((prev) => ({ ...prev, [member.id]: event.data.text ?? '' }));
              }
              break;
            case 'tool-activity':
              if (event.data.toolMessages) {
                capturedToolMessages = event.data.toolMessages;
                setMemberLiveTools((prev) => ({ ...prev, [member.id]: event.data.toolMessages || [] }));
              }
              break;
            case 'text-delta':
              if (event.data.text) {
                accumulatedText += event.data.text;
                setMemberStreaming((prev) => ({ ...prev, [member.id]: accumulatedText }));
              }
              break;
            case 'created-entities':
              if (event.data.createdEntities) {
                const {
                  departments,
                  teams,
                  projects: createdProjects,
                  members: createdMembers,
                } = event.data.createdEntities;
                if (departments?.length) {
                  for (const d of departments) await addDepartment(d);
                }
                if (teams?.length) {
                  for (const { departmentId, team } of teams) addSubTeam(departmentId, team);
                }
                if (createdProjects?.length) {
                  for (const p of createdProjects) await addOrgProject(p);
                }
                if (createdMembers?.length) {
                  for (const { teamId, member: m } of createdMembers) addTeamMember(teamId, m);
                }
              }
              break;
            case 'error':
              if (event.data.backendConversationId) {
                lastMemberBackendConvId = event.data.backendConversationId;
              }
              throw new Error(event.data.error || 'Unknown error');
            case 'done':
              finalSynthesis = event.data.finalSynthesis || accumulatedText;
              if (event.data.toolMessages?.length) {
                capturedToolMessages = event.data.toolMessages;
              }
              if (typeof event.data.durationMs === 'number') {
                capturedDurationMs = event.data.durationMs;
              }
              if (event.data.backendConversationId) {
                lastMemberBackendConvId = event.data.backendConversationId;
              }
              break;
          }
        }

        const agentMessage: OrgConversationMessage = {
          id: `msg-${Date.now()}-a`,
          sender: targetAgent.name,
          role: 'assistant',
          content: finalSynthesis || accumulatedText,
          timestamp: Date.now(),
          ...(capturedToolMessages.length > 0 ? { toolMessages: capturedToolMessages } : {}),
          durationMs: capturedDurationMs ?? Date.now() - turnStartedAt,
        };

        const finalConversation: OrgConversation = {
          ...interimConversation,
          summary: (finalSynthesis || accumulatedText).slice(0, 80),
          messages: [...updatedMessages, agentMessage],
          backendConversationId: lastMemberBackendConvId,
          timestamp: Date.now(),
        };
        addOrgConversation(finalConversation);
      } catch (err) {
        const errorContent = err instanceof Error ? err.message : String(err);
        const errorMsg: OrgConversationMessage = {
          id: `msg-${Date.now()}-err`,
          sender: targetAgent.name,
          role: 'system',
          content: `Error: ${errorContent}`,
          timestamp: Date.now(),
        };
        addOrgConversation({
          ...interimConversation,
          messages: [...updatedMessages, errorMsg],
          timestamp: Date.now(),
        });
      } finally {
        setConversationWorking(conv.id, false);
        setExecutingMemberIds((prev) => ({ ...prev, [member.id]: false }));
        setMemberLiveSteps((prev) => ({ ...prev, [member.id]: null }));
        setMemberStreaming((prev) => ({ ...prev, [member.id]: '' }));
        setMemberLiveTools((prev) => ({ ...prev, [member.id]: [] }));
        updateNodeStatus(member.id, 'recently_finished');
        setTimeout(() => updateNodeStatus(member.id, 'idle'), 3000);
      }
    },
    [
      executingMemberIds,
      getMemberConversation,
      t,
      updateNodeStatus,
      addOrgConversation,
      firstAvailableConfiguredModel,
      activeWorkspacePath,
      activeProject,
      activeTeam,
      hierarchy.rootCeo.workspacePath,
      hierarchy.departments,
      activeWorkspacePaths,
      activeDept,
      addDepartment,
      addSubTeam,
      addOrgProject,
      addTeamMember,
    ]
  );

  // Synchronize inputPrompt with per-thread draft
  const activeThreadId = activeConversation?.id;
  const attachments = useOrgChatAttachments(
    activeThreadId ?? 'org-new-chat',
    activeConversation?.backendConversationId
  );
  const getActiveChatTurn = useCallback(
    () => (activeThreadId ? activeChatTurns.get(activeThreadId) : undefined),
    [activeThreadId]
  );
  const localTurn = useSyncExternalStore(subscribeToChatTurns, getActiveChatTurn);
  const tail = activeConversation?.messages.at(-1);
  const pendingKey = tail?.role === 'user' ? tail.mainRunKey : undefined;
  const [recovered, setRecovered] = useState<{ runId: string; turn: ActiveChatTurn }>();
  const activeTurn = localTurn ?? (recovered?.runId === `run-${pendingKey}` ? recovered.turn : undefined);

  const executingLabel = t('team.organization.executing');
  const workingLabel = t('messages.activity.working');
  const thinkingLabel = t('conversation.thinking.label');
  const respondingLabel = t('team.organization.responding');
  const permissionLabel = t('messages.permissionRequest');
  // A reload loses activeChatTurns and the original invoke promise. Observe the
  // saved run key without sending or resuming the directive a second time.
  useEffect(() => {
    if (!pendingKey || !activeThreadId || localTurn || !ipcBridge.org.readTurn) return;
    const runId = `run-${pendingKey}`;
    let disposed = false;
    let ended = false;
    let revision = 0;
    let turn: ActiveChatTurn | undefined;
    const buffered: Array<{ seq?: number; payload: Record<string, unknown> }> = [];
    const apply = (payload: Record<string, unknown>) => {
      if (!turn) return;
      if (payload.phase === 'tool' && payload.toolFrame) {
        const tools = mergeOrgToolFrame(
          payload.toolFrame as import('@/common/adapter/ipcBridge').IResponseMessage,
          turn.tools
        );
        turn = { ...turn, tools, step: hasRunningToolMessages(tools) ? executingLabel : workingLabel };
      } else if (payload.phase === 'thought' && typeof payload.text === 'string') {
        turn = { ...turn, thoughtText: payload.text, step: thinkingLabel };
      } else if (payload.phase === 'responding' && typeof payload.text === 'string') {
        turn = { ...turn, content: (payload.replace ? '' : turn.content) + payload.text, step: respondingLabel };
      } else if (payload.phase === 'approval') {
        turn = { ...turn, step: permissionLabel };
      } else if (payload.phase === 'usage' && payload.tokenUsage && typeof payload.tokenUsage === 'object') {
        turn = {
          ...turn,
          tokenUsage: payload.tokenUsage as TokenUsageData,
          ...(typeof payload.contextLimit === 'number' ? { contextLimit: payload.contextLimit } : {}),
        };
      }
    };
    const read = async () => {
      const request = ++revision;
      const snapshot = await ipcBridge.org.readTurn(runId);
      if (disposed || request !== revision || getActiveChatTurn()) return;
      if (snapshot?.status === 'running') {
        if (ended) return;
        const tools = snapshot.tools.reduce<ToolMessage[]>((list, frame) => mergeOrgToolFrame(frame, list), []);
        turn = {
          controller: new AbortController(),
          cancel: () => ipcBridge.org.cancel({ runId }),
          step: hasRunningToolMessages(tools) ? executingLabel : thinkingLabel,
          activityLines: [],
          thoughtText: snapshot.thought,
          content: snapshot.content,
          tools,
          ...(snapshot.tokenUsage ? { tokenUsage: snapshot.tokenUsage } : {}),
          ...(typeof snapshot.contextLimit === 'number' ? { contextLimit: snapshot.contextLimit } : {}),
        };
        for (const event of buffered) {
          if (event.seq === undefined || event.seq > snapshot.seq) apply(event.payload);
        }
        buffered.length = 0;
        setRecovered({ runId, turn });
        setConversationWorking(activeThreadId, true);
        return;
      }
      ended = true;
      buffered.length = 0;
      if (snapshot?.status !== 'completed') return;
      const snap = getOrgStoreSnapshot();
      const chat = (snap.organizationConversations ?? snap.conversations).find((item) => item.id === activeThreadId);
      if (!chat || chat.messages.at(-1)?.mainRunKey !== pendingKey) return;
      const id = `msg-${pendingKey}-a`;
      const reply: OrgConversationMessage = {
        id,
        sender: chat.targetAgentName || currentTargetAgent.name,
        role: 'assistant',
        content: snapshot.summary,
        timestamp: snapshot.completedAt,
        tokenUsage: snapshot.tokenUsage,
        ...(turn?.tools.length ? { toolMessages: turn.tools } : {}),
      };
      const usage = snapshot.tokenUsage;
      const turns = usage ? { ...chat.turnsTokenUsage, [id]: usage } : chat.turnsTokenUsage;
      addOrgConversation({
        ...chat,
        messages: [...chat.messages, reply],
        summary: snapshot.summary.slice(0, 80),
        backendConversationId: snapshot.conversationId ?? chat.backendConversationId,
        contextLimit: snapshot.contextLimit ?? chat.contextLimit,
        ...(usage && turns
          ? {
              tokenUsage: usage,
              turnsTokenUsage: turns,
              cumulativeTokenUsage: chat.cumulativeTokenUsage
                ? sumTokenUsages({ previous: chat.cumulativeTokenUsage, [id]: usage })
                : sumTokenUsages(turns),
            }
          : {}),
      });
    };
    const refresh = (): void => {
      void read().catch((error: unknown) => {
        console.warn('[OrgChatView] Could not restore turn', error);
      });
    };
    const unsubscribe = ipcBridge.org.onOrgEvent((event) => {
      if (disposed || ended || event.payload?.runId !== runId) return;
      if (event.type === 'org.directiveEnded') {
        ended = true;
        setRecovered(undefined);
        setConversationWorking(activeThreadId, false);
        refresh();
      } else if (event.type === 'org.directiveActivity') {
        if (!turn) buffered.push({ seq: event.seq, payload: event.payload });
        else {
          apply(event.payload);
          setRecovered({ runId, turn });
        }
      }
    });
    refresh();
    return () => {
      disposed = true;
      unsubscribe();
      setRecovered(undefined);
      if (turn && !ended) setConversationWorking(activeThreadId, false);
    };
  }, [
    activeThreadId,
    pendingKey,
    localTurn,
    getActiveChatTurn,
    currentTargetAgent.name,
    addOrgConversation,
    setConversationWorking,
    executingLabel,
    workingLabel,
    thinkingLabel,
    respondingLabel,
    permissionLabel,
  ]);
  const isExecuting = Boolean(activeTurn);
  const backendConversationId = activeConversation?.backendConversationId ?? '';
  const { isProcessing: backendIsWorking } = useConversationRuntimeView(backendConversationId);
  const [backendActivity, setBackendActivity] = useState<{ conversationId: string; tools: ToolMessage[] }>();
  useEffect(() => {
    if (!backendConversationId || isExecuting || !backendIsWorking) return;
    const dispose = ipcBridge.conversation.responseStream?.on((frame) => {
      if (frame.conversation_id !== backendConversationId || frame.position === 'right') return;
      if (frame.type === 'finish') {
        setBackendActivity(undefined);
        return;
      }
      setBackendActivity((previous) => {
        const tools = previous?.conversationId === backendConversationId ? previous.tools : emptyToolMessages;
        const updated = mergeOrgToolFrame(frame, tools);
        return updated === tools ? previous : { conversationId: backendConversationId, tools: updated };
      });
    });
    return () => {
      dispose?.();
      setBackendActivity(undefined);
    };
  }, [backendConversationId, backendIsWorking, isExecuting]);
  const showWorking = isExecuting || backendIsWorking;
  const { presetAssistants } = useConversationAssistants();
  const [draftAssistantId, setDraftAssistantId] = useState<string>();
  const [draftAssistantModel, setDraftAssistantModel] = useState<OrgAgentModelConfig>();
  const [draftThoughtLevel, setDraftThoughtLevel] = useState<string>();
  const [draftClearedCli, setDraftClearedCli] = useState(false);
  const savedAgentRuntime = useMemo(
    () => (activeProject ? {} : agentPermanentRuntime(currentTargetAgent)),
    [activeProject, currentTargetAgent]
  );
  const selectedAssistantId = activeConversation
    ? activeConversation.assistantId
    : draftClearedCli
      ? undefined
      : (draftAssistantId ?? savedAgentRuntime.assistantId);
  const pinnedAssistant = presetAssistants.find((assistant) => assistant.id === selectedAssistantId);
  const runtimeCatalog = useManagedAgentRuntimeCatalog();
  const pinnedBackend = pinnedAssistant ? assistantRuntimeKey(pinnedAssistant) : undefined;
  const pinnedRuntime = runtimeCatalog.find(
    (agent) =>
      (pinnedAssistant?.agent_id && agent.id === pinnedAssistant.agent_id) ||
      (pinnedBackend && (agent.backend === pinnedBackend || agent.id === pinnedBackend))
  );
  const cliModelOptions = useMemo(() => {
    if (!selectedAssistantId || isAionrsAssistant(pinnedAssistant)) return undefined;
    return (
      buildAgentRuntimeModelInfo(pinnedRuntime)?.available_models ??
      (pinnedAssistant?.models ?? []).map((id) => ({ id, label: id }))
    );
  }, [selectedAssistantId, pinnedAssistant, pinnedRuntime]);
  const pinnedProviderModels =
    selectedAssistantId && isAionrsAssistant(pinnedAssistant) ? (pinnedAssistant?.models ?? []) : undefined;
  const nativeModel = useMemo<OrgAgentModelConfig | undefined>(() => {
    if (!cliModelOptions) return undefined;
    const info = buildAgentRuntimeModelInfo(pinnedRuntime);
    const model = cliModelOptions.find((option) => option.id === info?.current_model_id);
    return model ? { modelId: model.id, modelName: model.label || model.id } : undefined;
  }, [cliModelOptions, pinnedRuntime]);
  const effectiveDraftModel =
    draftAssistantModel ??
    (selectedAssistantId && selectedAssistantId === savedAgentRuntime.assistantId
      ? savedAgentRuntime.assistantModel
      : undefined);
  const composerModel = selectedAssistantId
    ? ((activeConversation ? activeConversation.assistantModel : effectiveDraftModel) ?? nativeModel)
    : currentAgentModel;
  const ceoUsage = useMemo(() => {
    const turns = activeConversation?.turnsTokenUsage ?? {};
    const messageTurns = Object.fromEntries(
      (activeConversation?.messages ?? []).flatMap((message) =>
        message.tokenUsage ? [[message.id, message.tokenUsage] as const] : []
      )
    );
    const history = Object.keys(turns).length ? turns : messageTurns;
    const completed =
      activeConversation?.cumulativeTokenUsage ??
      (Object.keys(history).length ? sumTokenUsages(history) : activeConversation?.tokenUsage);
    const live = activeTurn?.tokenUsage;
    if (!live) return completed ?? null;
    return completed ? sumTokenUsages({ completed, live }) : live;
  }, [activeConversation, activeTurn?.tokenUsage]);
  const orgTeammateUsage = useMemo(() => {
    if (!activeTeam || teamMembers.length === 0) return undefined;
    return teamMembers.map((member) => {
      const memberConvs = conversations.filter(
        (conv) =>
          (conv.teamId === activeTeam.id || conv.id === activeConversation?.id) &&
          (conv.targetAgentId === member.id || conv.agentId === member.id)
      );
      const convIds = Array.from(
        new Set(
          memberConvs.flatMap((conv) => [conv.id, conv.backendConversationId]).filter((id): id is string => Boolean(id))
        )
      );
      const aggregatedUsage = memberConvs.reduce<Record<string, TokenUsageData>>((acc, conv) => {
        const usage = conv.cumulativeTokenUsage ?? conv.tokenUsage;
        if (usage) acc[conv.id] = usage;
        return acc;
      }, {});
      const hasAggregatedUsage = Object.keys(aggregatedUsage).length > 0;
      return {
        id: member.id,
        name: member.name,
        isLeader: member.id === activeTeam.teamLeadAgent.id || member.role === 'lead' || member.role === 'team_lead',
        conversationId: convIds[0],
        conversationIds: convIds,
        modelId: member.model?.modelId,
        modelName: member.model?.modelName || member.model?.modelId,
        tokenUsage: hasAggregatedUsage ? sumTokenUsages(aggregatedUsage) : null,
      };
    });
  }, [activeTeam, teamMembers, conversations, activeConversation?.id]);
  const ceoUsageProps = {
    conversationId: backendConversationId || undefined,
    costConversationId: activeConversation?.id,
    modelKey: JSON.stringify([selectedAssistantId, composerModel?.providerId, composerModel?.modelId]),
    modelId: composerModel?.modelId,
    modelName: composerModel?.modelName || composerModel?.modelId,
    tokenUsage: activeTurn?.tokenUsage ?? activeConversation?.tokenUsage,
    cumulativeUsage: ceoUsage,
    contextLimit: activeTurn?.contextLimit ?? activeConversation?.contextLimit,
    teammates: orgTeammateUsage,
  };
  const thoughtLevelCatalog = cliModelOptions ? buildAgentRuntimeThoughtLevelOption(pinnedRuntime) : null;
  const effectiveDraftThoughtLevel =
    draftThoughtLevel ??
    (selectedAssistantId && selectedAssistantId === savedAgentRuntime.assistantId
      ? savedAgentRuntime.assistantThoughtLevel
      : undefined);
  const savedThoughtLevel = activeConversation ? activeConversation.assistantThoughtLevel : effectiveDraftThoughtLevel;
  const cliThoughtLevel = thoughtLevelCatalog?.options.length
    ? {
        ...thoughtLevelCatalog,
        currentValue: thoughtLevelCatalog.options.some((option) => option.value === savedThoughtLevel)
          ? (savedThoughtLevel ?? null)
          : (thoughtLevelCatalog.currentValue ?? null),
      }
    : null;
  const defaultCliLabel = t('team.organization.defaultCli');
  const getCliLabel = useCallback(
    (id: string | undefined) => {
      const assistant = presetAssistants.find((item) => item.id === id);
      return assistant ? resolveAssistantName(assistant, i18n.language) : id || defaultCliLabel;
    },
    [presetAssistants, i18n.language, defaultCliLabel]
  );
  const linkedId = currentTargetAgent.linkedAssistantId || currentTargetAgent.canonicalAgentId;
  const defaultAssistant =
    presetAssistants.find((item) => item.id === linkedId) ??
    presetAssistants.find((item) => item.source === 'generated' && isAionrsAssistant(item));

  const selectCli = (assistantId: string | undefined) => {
    if (showWorking) return;
    const nextAssistant = presetAssistants.find((item) => item.id === assistantId);
    const nextBackend = nextAssistant ? assistantRuntimeKey(nextAssistant) : undefined;
    const persistPermanentCli = () => {
      if (activeProject) return;
      if (assistantId) {
        updateAgentRuntime(currentTargetAgent.id, { assistantId, backend: nextBackend });
      } else {
        updateAgentRuntime(currentTargetAgent.id, { clear: true });
      }
    };
    if (!activeConversation) {
      if (assistantId !== selectedAssistantId) {
        setDraftAssistantModel(undefined);
        setDraftThoughtLevel(undefined);
      }
      setDraftClearedCli(!assistantId);
      setDraftAssistantId(assistantId);
      persistPermanentCli();
      return;
    }
    if (activeChatTurns.has(activeConversation.id)) return;
    const snap = getOrgStoreSnapshot();
    const latest = (snap.organizationConversations ?? snap.conversations).find(
      (item) => item.id === activeConversation.id
    );
    if (!latest) return;
    const defaultAssistantId = currentTargetAgent.linkedAssistantId || currentTargetAgent.canonicalAgentId;
    const updated = applyCliSwitch(latest, {
      assistantId,
      from: getCliLabel(latest.assistantId || defaultAssistantId),
      to: getCliLabel(assistantId || defaultAssistantId),
    });
    persistPermanentCli();
    if (updated === latest) return;
    clearTimeout(autoResumeTimersRef.current.get(latest.id));
    autoResumeTimersRef.current.delete(latest.id);
    addOrgConversation(updated);
    return updated;
  };

  const renderCliSelector = (label?: string, onSelectAssistant: (id?: string) => void = selectCli) => (
    <OrgCliSelector
      currentAssistantId={selectedAssistantId}
      onSelectAssistant={onSelectAssistant}
      disabled={showWorking}
      label={label ?? (!selectedAssistantId && defaultAssistant ? getCliLabel(defaultAssistant.id) : undefined)}
    />
  );
  const supportsCliSwitch =
    !activeConversation?.backendTeamId && (isCeoChat || Boolean(activeProject || activeDept || activeTargetAgent));
  const isQuotaError = (error: string) => classifyChatError(error) === 'rateLimit' || /\bquota\b/i.test(error);
  const detachedTools =
    backendIsWorking && backendActivity?.conversationId === backendConversationId
      ? backendActivity.tools
      : emptyToolMessages;
  const liveStepText =
    activeTurn?.step ??
    (hasRunningToolMessages(detachedTools)
      ? t('team.organization.executing')
      : t('conversation.thinking.label', { defaultValue: 'Thinking...' }));
  const streamingContent = activeTurn?.content ?? '';
  const liveToolMessages = activeTurn?.tools ?? detachedTools;
  const liveActivityText = useMemo(() => {
    const sections: string[] = [];
    const lines = activeTurn?.activityLines?.length ? activeTurn.activityLines : [liveStepText];
    if (lines.length > 0) {
      sections.push(lines.map((line) => `• ${line}`).join('\n'));
    }
    if (activeTurn?.thoughtText?.trim()) {
      sections.push(activeTurn.thoughtText.trim());
    }
    return sections.join('\n\n') || null;
  }, [activeTurn?.activityLines, activeTurn?.thoughtText, liveStepText]);
  const selectConversationInView = (id: string) => {
    if (isDocked) {
      onConversationCreated?.(id);
      return;
    }
    if (isSideBySidePane) setSelectedConversationId(id, conversationIdProp);
    else setSelectedConversationId(id);
  };
  useEffect(() => {
    if (activeThreadId) {
      setInputPrompt(draftsByThreadId[activeThreadId] ?? '');
    }
  }, [activeThreadId]);

  const handleInputChange = (val: string) => {
    setInputPrompt(val);
    if (activeThreadId) {
      setDraftsByThreadId((prev) => ({ ...prev, [activeThreadId]: val }));
    }
  };

  const handleOpenWorkspaceFolder = useCallback(async () => {
    if (!activeWorkspacePath) {
      setIsMasterModalOpen(true);
      return;
    }
    try {
      await ipcBridge.shell.openFolderWith.invoke({ folder_path: activeWorkspacePath, tool: 'explorer' });
    } catch (err) {
      console.warn('[OrgChatView] Failed to open workspace folder:', err);
      Message.error(t('team.organization.openFolderFailed', { defaultValue: 'Could not open the working folder' }));
    }
  }, [activeWorkspacePath, t]);

  const handleClearWorkspaceFolder = useCallback(
    (e: Pick<Event, 'stopPropagation'>) => {
      e.stopPropagation();
      updateRootCeo({ workspacePath: null });
      Message.info(t('team.organization.workspaceUnbound', { defaultValue: 'Organization workspace unbound' }));
    },
    [updateRootCeo, t]
  );

  const handleSelectCreatedEntity = useCallback(
    (ref: OrgCreatedEntityRef) => {
      if (isDocked) return;
      if (ref.type === 'department') {
        setSelectedDepartment(ref.id);
        setSelectedTeam(null);
        setSelectedProject(null);
      } else if (ref.type === 'project') {
        setSelectedProject(ref.id);
      } else if (ref.type === 'team') {
        if (ref.departmentId) setSelectedDepartment(ref.departmentId);
        setSelectedTeam(ref.id);
        setSelectedProject(null);
      } else if (ref.departmentId) {
        // Member refs carry their team id in departmentId.
        setSelectedTeam(ref.departmentId);
      }
      setOrgViewMode('canvas');
      void navigate('/organization');
    },
    [isDocked, navigate, setOrgViewMode, setSelectedDepartment, setSelectedProject, setSelectedTeam]
  );

  const handleSelectChatModel = useCallback(
    async (agent: OrgAgentMember, conversation: OrgConversation | undefined, newModel: OrgAgentModelConfig) => {
      if (pendingModelUpdates.current.has(agent.id)) return;
      pendingModelUpdates.current.add(agent.id);
      setChangingModelIds((ids) => [...ids, agent.id]);
      try {
        updateAgentModel(agent.id, newModel);
        if (activeProject && agent.id === activeProjectHead?.id) {
          void upsertOrgProject({ ...activeProject, model: newModel });
        }

        if (!conversation?.backendConversationId) {
          Message.success(
            t('team.organization.modelSet', {
              defaultValue: 'Model set to {{model}} for {{agent}}',
              model: newModel.modelName || newModel.modelId,
              agent: agent.name,
            })
          );
          return;
        }

        let applied = false;
        if (agent.assistant_backend !== 'acp') {
          try {
            applied = Boolean(
              await ipcBridge.conversation.update.invoke({
                id: conversation.backendConversationId,
                updates: { model: { id: newModel.providerId || 'default', use_model: newModel.modelId } },
              })
            );
          } catch {
            // A fresh backend session can apply a choice the current runtime rejected.
          }
        }
        if (applied) {
          Message.info(t('team.organization.modelUpdatedApplied'));
          return;
        }

        const snap = getOrgStoreSnapshot();
        const latest = (snap.organizationConversations ?? snap.conversations).find(
          (item) => item.id === conversation.id
        );
        if (latest?.backendConversationId === conversation.backendConversationId) {
          addOrgConversation({ ...latest, backendConversationId: undefined });
        }
        Message.info(t('team.organization.modelUpdatedSessionReset'));
      } finally {
        pendingModelUpdates.current.delete(agent.id);
        setChangingModelIds((ids) => ids.filter((id) => id !== agent.id));
      }
    },
    [activeProject, activeProjectHead?.id, addOrgConversation, t, updateAgentModel, upsertOrgProject]
  );

  const handleApplyMemberSessionMode = useCallback(
    async (member: OrgAgentMember, conversation: OrgConversation | undefined, mode: string, modeOptionId = 'mode') => {
      updateMember(member.id, { sessionMode: mode });
      const backendConvId = conversation?.backendConversationId;
      if (backendConvId) {
        try {
          if (activeTeam?.backendTeamId) {
            await ipcBridge.team.setConfigOption.invoke({
              team_id: activeTeam.backendTeamId,
              conversation_id: backendConvId,
              option_id: modeOptionId,
              value: mode,
            });
          } else if (member.assistant_backend && member.assistant_backend !== 'aionrs') {
            await ipcBridge.acpConversation.setConfigOption.invoke({
              conversation_id: backendConvId,
              option_id: modeOptionId,
              value: mode,
            });
          }
        } catch {
          // Best-effort live sync; persisted member.sessionMode applies on next session start.
        }
      }
      if (activeTeam?.backendTeamId && member.id === activeTeam.teamLeadAgent.id) {
        void ipcBridge.team.setSessionMode
          .invoke({ team_id: activeTeam.backendTeamId, session_mode: mode })
          .catch(() => {});
      }
    },
    [activeTeam?.backendTeamId, activeTeam?.teamLeadAgent.id, updateMember]
  );

  const resolveMemberCliAssistantId = useCallback(
    (member: OrgAgentMember): string | undefined => {
      const explicitId = member.permanentCli?.assistantId ?? member.linkedAssistantId;
      if (explicitId && presetAssistants.some((a) => a.id === explicitId)) {
        return explicitId;
      }
      const backend = (member.permanentCli?.backend || member.assistant_backend || member.executionEngine || '')
        .trim()
        .toLowerCase();
      if (backend && backend !== 'acp' && backend !== 'settings') {
        const matched =
          presetAssistants.find((a) => a.source === 'generated' && assistantRuntimeKey(a).toLowerCase() === backend) ??
          presetAssistants.find((a) => assistantRuntimeKey(a).toLowerCase() === backend);
        if (matched) return matched.id;
      }
      return explicitId;
    },
    [presetAssistants]
  );

  const handleSelectMemberCli = useCallback(
    (member: OrgAgentMember, assistantId: string | undefined) => {
      if (!assistantId || executingMemberIds[member.id]) return;
      const selected = presetAssistants.find((a) => a.id === assistantId);
      if (!selected) return;
      const backendKey = assistantRuntimeKey(selected).trim().toLowerCase();
      const isProviderBacked = backendKey === 'settings' || backendKey === 'aionrs';
      updateMember(member.id, {
        assistant_backend: backendKey,
        executionEngine: isProviderBacked ? 'settings' : (backendKey as OrgAgentMember['executionEngine']),
        permanentCli: {
          ...member.permanentCli,
          assistantId: selected.id,
          backend: backendKey,
        },
      });
      const conv = getMemberConversation(member);
      const previousAssistantId = conv.assistantId || resolveMemberCliAssistantId(member);
      const updatedConv = applyCliSwitch(conv, {
        assistantId: selected.id,
        from: getCliLabel(previousAssistantId),
        to: getCliLabel(selected.id),
      });
      if (updatedConv !== conv) {
        addOrgConversation(updatedConv);
      }
    },
    [
      addOrgConversation,
      executingMemberIds,
      getCliLabel,
      getMemberConversation,
      presetAssistants,
      resolveMemberCliAssistantId,
      updateMember,
    ]
  );

  const updatePinnedRuntime = (patch: Pick<OrgConversation, 'assistantModel' | 'assistantThoughtLevel'>) => {
    if (showWorking) return;
    const persistPermanentRuntime = () => {
      if (activeProject || !selectedAssistantId) return;
      updateAgentRuntime(currentTargetAgent.id, {
        assistantId: selectedAssistantId,
        backend: pinnedBackend,
        ...(patch.assistantModel !== undefined ? { model: patch.assistantModel } : {}),
        ...(patch.assistantThoughtLevel !== undefined ? { thoughtLevel: patch.assistantThoughtLevel } : {}),
      });
    };
    if (!activeConversation) {
      if (patch.assistantModel) setDraftAssistantModel(patch.assistantModel);
      if (patch.assistantThoughtLevel) setDraftThoughtLevel(patch.assistantThoughtLevel);
      persistPermanentRuntime();
      return;
    }
    if (activeChatTurns.has(activeConversation.id)) return;
    const snap = getOrgStoreSnapshot();
    const latest = (snap.organizationConversations ?? snap.conversations).find(
      (conversation) => conversation.id === activeConversation.id
    );
    if (!latest || latest.assistantId !== selectedAssistantId) return;
    clearTimeout(autoResumeTimersRef.current.get(latest.id));
    autoResumeTimersRef.current.delete(latest.id);
    addOrgConversation({ ...latest, ...patch, backendConversationId: undefined });
    persistPermanentRuntime();
  };

  const selectComposerModel = (model: OrgAgentModelConfig) => {
    if (!selectedAssistantId) {
      void handleSelectChatModel(currentTargetAgent, activeConversation, model);
      return;
    }
    if (composerModel?.modelId === model.modelId && composerModel.providerId === model.providerId) return;
    updatePinnedRuntime({ assistantModel: model });
  };

  const selectThoughtLevel = (value: string, model?: OrgAgentModelConfig) => {
    if (!cliThoughtLevel?.options.some((option) => option.value === value)) return;
    if (
      value === savedThoughtLevel &&
      (!model || (model.modelId === composerModel?.modelId && model.providerId === composerModel?.providerId))
    )
      return;
    updatePinnedRuntime({ ...(model ? { assistantModel: model } : {}), assistantThoughtLevel: value });
  };

  const messages = useMemo<OrgConversationMessage[]>(() => {
    return activeConversation?.messages ?? [];
  }, [activeConversation]);

  useLayoutEffect(() => {
    if (scrollRef.current) {
      followChatScroll.current = true;
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [activeThreadId, messages.length, isExecuting]);

  useLayoutEffect(() => {
    const chat = scrollRef.current;
    if (isExecuting && chat && followChatScroll.current) chat.scrollTop = chat.scrollHeight;
  }, [isExecuting, streamingContent, liveStepText, liveToolMessages]);

  const isHaltedMessage = useCallback(
    (msg: OrgConversationMessage) => {
      const haltedPrefix = t('team.organization.halted', { defaultValue: 'Halted:' });
      return isInterruptedErrorMessage(msg, haltedPrefix);
    },
    [t]
  );

  const projectWelcome = Boolean(
    activeProject && !activeConversation?.backendTeamId && !messages.length && !showWorking
  );

  useEffect(() => {
    if (!projectWelcome || !activeProject) return;
    const hasConfiguredTeam =
      Boolean(
        activeProject.backendTeamId || activeProject.cliDefaults?.leaderAssistantId || activeProject.leadAssistantId
      ) || conversations.some((c) => c.projectId === activeProject.id && Boolean(c.backendTeamId));
    if (hasConfiguredTeam) return;
    if (promptedNewProjectIdsRef.current.has(activeProject.id)) return;
    promptedNewProjectIdsRef.current.add(activeProject.id);
    setParallelLaunchTarget('project');
  }, [projectWelcome, activeProject, conversations]);
  const lastChatMessageIndex = messages.findLastIndex((message) => !message.cliSwitch);

  const canResumeInterruptedTask = useMemo(() => {
    if (isExecuting || !messages.length) return false;
    const lastMsg = messages.findLast((message) => !message.cliSwitch);
    if (!lastMsg) return false;
    const hasTask = Boolean(findLastSubstantiveUserMessage(messages));
    if (!hasTask) return false;
    return isHaltedMessage(lastMsg) || lastMsg.role === 'user';
  }, [isExecuting, messages, isHaltedMessage]);

  const stopExecution = useCallback(async () => {
    const turn = getActiveChatTurn() ?? activeTurn;
    if (!turn || turn.controller.signal.aborted) return;
    turn.controller.abort();
    try {
      await turn.cancel?.();
    } catch (error) {
      console.warn('[OrgChatView] Failed to cancel turn:', error);
    }
  }, [getActiveChatTurn, activeTurn]);

  // Core execution logic that can reuse an existing user message (for retry/resume)
  const executeTurn = useCallback(
    async (
      prompt: string,
      existingUserMessage?: OrgConversationMessage,
      overrideMessages?: OrgConversationMessage[],
      isAutoResume = false,
      newFiles?: ChatFileRef[],
      switchedConversation?: OrgConversation,
      isCompactTurn = false
    ) => {
      const turnConversation = switchedConversation ?? activeConversation;
      if (turnConversation && activeChatTurns.has(turnConversation.id)) return;
      const turnStartedAt = Date.now();
      setErrorState(null);
      setDraftsByThreadId((prev) => {
        const next = { ...prev };
        if (activeThreadId) delete next[activeThreadId];
        return next;
      });

      // Step 1b: auto-title from first user message (first 40 chars, trimmed)
      const isNewChatTitle =
        !turnConversation?.title ||
        turnConversation.title === t('team.organization.newChat', { defaultValue: 'New chat' }) ||
        turnConversation.title === t('team.organization.newCeoChat', { defaultValue: 'New CEO Chat' });
      const autoTitle = isNewChatTitle ? computeAutoTitle(prompt, turnConversation?.title) : undefined;

      const isCeoDirective = isCeoChat;

      const turnAssistantId = turnConversation ? turnConversation.assistantId : selectedAssistantId;
      const turnAssistantModel =
        (turnConversation ? turnConversation.assistantModel : effectiveDraftModel) ??
        (turnAssistantId &&
        turnAssistantId === selectedAssistantId &&
        !turnConversation?.backendConversationId &&
        !existingUserMessage
          ? nativeModel
          : undefined);
      const resolvedModel = turnAssistantId
        ? turnAssistantModel
        : currentAgentModel && currentAgentModel.modelId !== 'claude-3-7-sonnet'
          ? currentAgentModel
          : currentTargetAgent.model?.modelId !== 'claude-3-7-sonnet'
            ? currentTargetAgent.model
            : firstAvailableConfiguredModel;

      const targetAgent: OrgAgentMember = {
        ...currentTargetAgent,
        status: currentTargetAgent.status === 'error' ? 'working' : currentTargetAgent.status,
        model: turnAssistantId ? turnAssistantModel : resolvedModel || currentTargetAgent.model,
        assistant_backend:
          currentTargetAgent.assistant_backend === 'acp' &&
          (!resolvedModel || resolvedModel.modelId !== 'claude-3-7-sonnet')
            ? 'aionrs'
            : currentTargetAgent.assistant_backend || 'aionrs',
      };
      const activeWorkspace = isCeoDirective
        ? ceoBoundWorkspacePath ||
          hierarchy.rootCeo.workspacePath ||
          activeWorkspacePath ||
          targetAgent.workspacePath ||
          'workspace'
        : activeWorkspacePath ||
          activeProject?.workspacePath ||
          activeProject?.path ||
          activeTeam?.workspacePath ||
          targetAgent.workspacePath ||
          hierarchy.rootCeo.workspacePath ||
          'workspace';

      const baseSystemContext = isCeoDirective
        ? ''
        : buildAgentSystemContext({
            agent: targetAgent,
            projectName: activeProject?.name,
            projectGoal: activeProject?.goal || activeProject?.description,
            workspacePath: activeWorkspace,
            workspacePaths: activeWorkspacePaths,
            departmentName: activeDept?.name,
            departmentId: activeDept?.id,
            roleLabel: targetAgent.title || targetAgent.role,
          });
      const systemContext = extraSystemContext?.trim()
        ? [baseSystemContext, extraSystemContext.trim()].filter(Boolean).join('\n\n')
        : baseSystemContext;

      const initialStep = isCeoDirective
        ? t('team.organization.evaluatingDirective', {
            defaultValue: 'Evaluating directive at Global Executive HQ...',
          })
        : t('team.organization.communicatingWithAgent', {
            defaultValue: 'Communicating with {{agent}} [Model: {{model}}]...',
            agent: targetAgent.name,
            model: turnAssistantId
              ? [
                  getCliLabel(turnAssistantId),
                  turnAssistantModel?.modelName || turnAssistantModel?.modelId || t('common.defaultModel'),
                ].join(' · ')
              : currentAgentModel?.modelName || currentAgentModel?.modelId || t('common.defaultModel'),
          });

      let promptToSend = prompt;
      if (lastAskUserPayloadRef.current) {
        const askPayload = lastAskUserPayloadRef.current;
        lastAskUserPayloadRef.current = null;
        setActiveAskLineup(null);
        const res = handleUserAnswerAsk(askPayload, promptToSend);
        promptToSend = res.answer;
      }

      // Use existing user message or create new one
      const files = existingUserMessage?.files ?? newFiles;
      const turnThoughtLevel = turnConversation ? turnConversation.assistantThoughtLevel : effectiveDraftThoughtLevel;
      const userMessage: OrgConversationMessage = existingUserMessage ?? {
        id: `msg-${Date.now()}-u`,
        sender: 'User',
        role: 'user',
        content: promptToSend,
        ...(files?.length ? { files } : {}),
        timestamp: Date.now(),
        mainRunKey: crypto.randomUUID(),
        ...(turnAssistantModel ? { assistantModel: turnAssistantModel } : {}),
        ...(turnThoughtLevel ? { assistantThoughtLevel: turnThoughtLevel } : {}),
      };

      const targetConvId =
        turnConversation?.id ??
        (isCeoDirective
          ? `conv-ceo-${Date.now()}`
          : activeProject
            ? `conv-proj-${activeProject.id}-${Date.now()}`
            : activeTeam
              ? `conv-team-${activeTeam.id}-${Date.now()}`
              : activeTargetAgent
                ? `conv-direct-${targetAgent.id}-${Date.now()}`
                : `conv-ceo-${Date.now()}`);
      const initialConvTitle =
        // Step 1b: auto-title from first user message
        autoTitle ??
        turnConversation?.title ??
        (isCeoDirective
          ? `Directive: ${prompt.slice(0, 36)}...`
          : activeProject
            ? `${activeProject.name} - Chat`
            : activeTeam
              ? `${activeTeam.name} - Chat`
              : activeTargetAgent
                ? `Chat with ${targetAgent.name}`
                : `Directive: ${prompt.slice(0, 36)}...`);

      // Optimistically update conversation with user message
      const existingMessages = overrideMessages ?? turnConversation?.messages ?? [];
      // Filter out any existing error messages
      const cleanMessages = existingMessages.filter((m) => !isHaltedMessage(m));
      const nextMessages =
        existingUserMessage && cleanMessages.some((m) => m.id === existingUserMessage.id)
          ? cleanMessages
          : [...cleanMessages, userMessage];
      // Explicit user-bound scope takes priority over soft prompt-detected work context
      const ceoWorkContext = isCeoDirective
        ? ceoBoundProject
          ? { departmentId: ceoBoundProject.departmentId || ceoBoundDepartment?.id, projectId: ceoBoundProject.id }
          : ceoBoundDepartment
            ? { departmentId: ceoBoundDepartment.id, projectId: undefined }
            : resolveCeoWorkContext({
                prompt: promptToSend,
                hierarchy,
                projects,
                resume: {
                  departmentId: turnConversation?.linkedDepartmentId,
                  projectId: turnConversation?.linkedProjectId,
                },
              })
        : undefined;

      const interimConversation: OrgConversation = {
        id: targetConvId,
        title: initialConvTitle,
        type: isCeoDirective
          ? 'ceo_directive'
          : activeProject || activeTeam
            ? 'team_execution'
            : activeTargetAgent
              ? 'agent_direct'
              : turnConversation?.type || 'ceo_directive',
        sourceNodeId: isCeoDirective
          ? 'root-ceo'
          : turnConversation?.sourceNodeId || activeTeam?.id || activeDept?.id || 'root-ceo',
        targetNodeId: isCeoDirective
          ? 'root-ceo'
          : turnConversation?.targetNodeId || activeTeam?.id || activeDept?.id || 'root-ceo',
        departmentId: isCeoDirective ? undefined : activeDept?.id || turnConversation?.departmentId,
        mode: 'organization',
        projectId: isCeoDirective ? undefined : activeProject?.id,
        linkedDepartmentId: isCeoDirective ? ceoWorkContext?.departmentId : turnConversation?.linkedDepartmentId,
        linkedProjectId: isCeoDirective ? ceoWorkContext?.projectId : turnConversation?.linkedProjectId,
        teamId: isCeoDirective ? undefined : activeProject ? undefined : turnConversation?.teamId || activeTeam?.id,
        targetAgentId: targetAgent.id,
        targetRole: targetAgent.role,
        targetAgentName: targetAgent.name,
        targetAgentModel: targetAgent.model,
        backendConversationId: turnConversation?.backendConversationId,
        tokenUsage: turnConversation?.tokenUsage,
        turnsTokenUsage: turnConversation?.turnsTokenUsage,
        cumulativeTokenUsage: turnConversation?.cumulativeTokenUsage,
        contextLimit: turnConversation?.contextLimit,
        tokensSaved: turnConversation?.tokensSaved,
        assistantId: turnAssistantId,
        assistantModel: turnAssistantModel,
        assistantThoughtLevel: turnThoughtLevel,
        timestamp: Date.now(),
        summary: prompt,
        messages: nextMessages,
      };
      const saveTurnConversation = (conversation: OrgConversation) =>
        addOrgConversation({ ...conversation, mode: turnConversation?.mode ?? activeScope });
      const pendingResume = autoResumeTimersRef.current.get(targetConvId);
      if (pendingResume !== undefined) {
        clearTimeout(pendingResume);
        autoResumeTimersRef.current.delete(targetConvId);
      }
      const abortController = new AbortController();
      let turn: ActiveChatTurn = {
        controller: abortController,
        step: initialStep,
        activityLines: initialStep ? [initialStep] : [],
        thoughtText: '',
        content: '',
        tools: emptyToolMessages,
      };
      const updateTurn = (update: Partial<ActiveChatTurn>) => {
        turn = { ...turn, ...update };
        publishChatTurn(targetConvId, turn);
      };
      publishChatTurn(targetConvId, turn);
      saveTurnConversation(interimConversation);
      if (!turnConversation) {
        setDraftAssistantId(undefined);
        setDraftAssistantModel(undefined);
        setDraftThoughtLevel(undefined);
        setDraftClearedCli(false);
      }
      if (isDocked && !turnConversation) {
        onConversationCreated?.(targetConvId);
      }
      if (!effectiveSideBySide && !isAutoResume && selectedConversationId !== targetConvId) {
        setSelectedConversationId(targetConvId);
      }
      setConversationWorking(targetConvId, true);
      updateNodeStatus(targetAgent.id, 'working');

      if (!isAutoResume) {
        autoResumeAttemptsRef.current[targetConvId] = 0;
      }

      const scheduleAutoResume = (failedConv: OrgConversation) => {
        if (userMessage.mainRunKey || !autoResumeOnError || abortController.signal.aborted) return;
        const attempts = autoResumeAttemptsRef.current[targetConvId] ?? 0;
        const maxAttempts = 3;
        if (attempts >= maxAttempts) return;
        const lastTaskMsg = findLastSubstantiveUserMessage(failedConv.messages);
        if (!lastTaskMsg) return;

        autoResumeAttemptsRef.current[targetConvId] = attempts + 1;
        const nextAttempt = attempts + 1;
        Message.info(
          t('team.organization.autoResuming', {
            defaultValue: 'Error occurred. Auto-resuming task ({{attempt}}/{{max}})...',
            attempt: nextAttempt,
            max: maxAttempts,
          })
        );
        const messagesWithoutError = failedConv.messages.filter((m) => !isHaltedMessage(m));
        const resumePrompt = buildResumePromptWithContext('Resume', failedConv.messages);
        autoResumeTimersRef.current.set(
          targetConvId,
          setTimeout(() => {
            autoResumeTimersRef.current.delete(targetConvId);
            void executeTurn(resumePrompt, lastTaskMsg, messagesWithoutError, true);
          }, 1500)
        );
      };

      let lastBackendConvId: string | undefined = turnConversation?.backendConversationId;
      try {
        if (userMessage.mainRunKey && !(await flushPendingConversations())) {
          throw new Error(t('common.saveFailed'));
        }
        if (abortController.signal.aborted) return;
        let accumulatedText = '';
        let finalSynthesis = '';
        let capturedToolMessages: ToolMessage[] = [];
        let capturedDurationMs: number | undefined;
        let capturedTokenUsage: TokenUsageData | undefined;
        let capturedContextLimit: number | undefined;
        let capturedTokensSaved: number | undefined;
        let createdEntitiesMsg: OrgConversationMessage | null = null;

        // Unified execution: CEO, project head, team lead and member all go
        // through runAgentTurn with the active thread's target.
        const { events, cancel } = runAgentTurn({
          hierarchy,
          projects,
          threadId: targetConvId,
          target: activeChatTarget,
          userText: promptToSend,
          files,
          agent: targetAgent,
          workspacePath: activeWorkspace,
          systemContext,
          conversation: interimConversation,
          userMessageId: userMessage.id,
          isCeo: isCeoDirective,
          onNodeStatusUpdate: updateNodeStatus,
          signal: abortController.signal,
          mainRun: userMessage.mainRunKey
            ? { key: userMessage.mainRunKey, resume: Boolean(existingUserMessage) }
            : undefined,
        });

        updateTurn({ cancel });

        for await (const event of events) {
          if (abortController.signal.aborted) break;
          touchNodeActivity?.(targetAgent.id);
          switch (event.type) {
            case 'step': {
              const nextStep = event.data.step
                ? `${event.data.step.from} -> ${event.data.step.to}: ${event.data.step.message}`
                : event.data.text;
              const nextLines =
                nextStep && turn.activityLines[turn.activityLines.length - 1] !== nextStep
                  ? [...turn.activityLines, nextStep]
                  : turn.activityLines;
              const nextThought = event.data.thought
                ? turn.thoughtText.endsWith(event.data.thought)
                  ? turn.thoughtText
                  : turn.thoughtText
                    ? `${turn.thoughtText}\n${event.data.thought}`
                    : event.data.thought
                : turn.thoughtText;
              updateTurn({
                ...(nextStep ? { step: nextStep } : {}),
                activityLines: nextLines,
                thoughtText: nextThought,
              });
              break;
            }
            case 'tool-activity':
              if (event.data.toolMessages) {
                capturedToolMessages = event.data.toolMessages;
                updateTurn({ tools: capturedToolMessages });
              }
              break;
            case 'usage':
              if (event.data.tokenUsage) {
                capturedTokenUsage = event.data.tokenUsage;
                if (typeof event.data.contextLimit === 'number') {
                  capturedContextLimit = event.data.contextLimit;
                }
                updateTurn({
                  tokenUsage: capturedTokenUsage,
                  ...(capturedContextLimit !== undefined ? { contextLimit: capturedContextLimit } : {}),
                });
              }
              break;
            case 'text-delta':
              if (event.data.text) {
                accumulatedText = event.data.replace ? event.data.text : accumulatedText + event.data.text;
                updateTurn({ content: accumulatedText });
              }
              break;
            case 'created-entities':
              if (event.data.createdEntities) {
                const { departments, teams, projects: createdProjects, members } = event.data.createdEntities;
                // Apply to store
                if (departments?.length) {
                  for (const dept of departments) await addDepartment(dept);
                }
                if (teams?.length) {
                  for (const { departmentId, team } of teams) addSubTeam(departmentId, team);
                }
                if (createdProjects?.length) {
                  for (const proj of createdProjects) await addOrgProject(proj);
                }
                if (members?.length) {
                  for (const { teamId, member } of members) addTeamMember(teamId, member);
                }

                // Create "Created:" card message
                const createdParts: string[] = [];
                if (departments?.length)
                  createdParts.push(
                    `${departments.length} department(s): ${departments.map((d) => d.name).join(', ')}`
                  );
                if (teams?.length)
                  createdParts.push(`${teams.length} team(s): ${teams.map((t) => t.team.name).join(', ')}`);
                if (createdProjects?.length)
                  createdParts.push(
                    `${createdProjects.length} project(s): ${createdProjects.map((p) => p.name).join(', ')}`
                  );
                if (members?.length)
                  createdParts.push(`${members.length} member(s): ${members.map((m) => m.member.name).join(', ')}`);

                if (createdParts.length > 0) {
                  const entityRefs: import('@/types/organization').OrgCreatedEntityRef[] = [];
                  if (departments?.length) {
                    departments.forEach((d) =>
                      entityRefs.push({ type: 'department', id: d.id, name: d.name, departmentId: d.id })
                    );
                  }
                  if (teams?.length) {
                    teams.forEach((t) =>
                      entityRefs.push({
                        type: 'team',
                        id: t.team.id,
                        name: t.team.name,
                        departmentId: t.departmentId,
                      })
                    );
                  }
                  if (createdProjects?.length) {
                    createdProjects.forEach((p) =>
                      entityRefs.push({ type: 'project', id: p.id, name: p.name, departmentId: p.departmentId })
                    );
                  }
                  if (members?.length) {
                    members.forEach((m) =>
                      entityRefs.push({
                        type: 'member',
                        id: m.member.id,
                        name: m.member.name,
                        departmentId: m.teamId,
                      })
                    );
                  }

                  createdEntitiesMsg = {
                    id: `msg-${Date.now()}-created`,
                    sender: 'System',
                    role: 'system',
                    content: `${t('team.organization.createdEntities', { defaultValue: 'Created:' })}\n${createdParts.join('\n')}`,
                    timestamp: Date.now(),
                    createdEntities: entityRefs,
                  };
                }
              }
              break;
            case 'error':
              if (event.data.backendConversationId) {
                lastBackendConvId = event.data.backendConversationId;
              }
              throw new Error(event.data.error || 'Unknown error');
            case 'done':
              finalSynthesis = event.data.finalSynthesis || accumulatedText;
              if (event.data.toolMessages?.length) {
                capturedToolMessages = event.data.toolMessages;
              }
              if (typeof event.data.durationMs === 'number') {
                capturedDurationMs = event.data.durationMs;
              }
              if (event.data.backendConversationId) {
                lastBackendConvId = event.data.backendConversationId;
              }
              if (event.data.tokenUsage) {
                capturedTokenUsage = event.data.tokenUsage;
              }
              if (typeof event.data.contextLimit === 'number') {
                capturedContextLimit = event.data.contextLimit;
              }
              if (typeof event.data.tokensSaved === 'number' && event.data.tokensSaved > 0) {
                capturedTokensSaved = event.data.tokensSaved;
              }
              break;
          }
        }

        if (abortController.signal.aborted) {
          return;
        }

        const finalContent = finalSynthesis || accumulatedText;
        const turnTokenUsage = capturedTokenUsage ?? estimateTurnTokenUsage(finalContent, promptToSend);
        const agentMessageId = `msg-${Date.now()}-a`;
        const agentMessage: OrgConversationMessage = {
          id: agentMessageId,
          sender: targetAgent.name,
          role: 'assistant',
          content: finalContent,
          timestamp: Date.now(),
          ...(capturedToolMessages.length > 0 ? { toolMessages: capturedToolMessages } : {}),
          durationMs: capturedDurationMs ?? Date.now() - turnStartedAt,
          tokenUsage: turnTokenUsage,
          ...(isCompactTurn ? { isCompactionSummary: true } : {}),
        };

        const updatedTurnsTokenUsage: Record<string, TokenUsageData> = {
          ...interimConversation.turnsTokenUsage,
          [agentMessageId]: turnTokenUsage,
        };
        const updatedCumulativeTokenUsage =
          isCeoDirective && interimConversation.cumulativeTokenUsage
            ? sumTokenUsages({ previous: interimConversation.cumulativeTokenUsage, [agentMessageId]: turnTokenUsage })
            : sumTokenUsages(updatedTurnsTokenUsage);
        const updatedContextLimit =
          capturedContextLimit ?? interimConversation.contextLimit ?? turnConversation?.contextLimit;
        const updatedTokensSaved =
          (interimConversation.tokensSaved ?? turnConversation?.tokensSaved ?? 0) + (capturedTokensSaved ?? 0);

        recordTokenUsageTurn({
          conversationId: targetConvId,
          turnId: agentMessageId,
          owner: {
            chat_title: interimConversation.title,
            department_id: isCeoDirective ? undefined : (activeDept?.id ?? interimConversation.departmentId),
            project_id: isCeoDirective ? undefined : (activeProject?.id ?? interimConversation.projectId),
            team_id: isCeoDirective
              ? undefined
              : (turnConversation?.teamId ??
                interimConversation.teamId ??
                (activeProject?.teamIds?.length === 1 ? activeProject.teamIds[0] : undefined)),
            mode: 'organization',
          },
          provider: turnAssistantId || targetAgent.assistant_backend || 'organization',
          model: turnAssistantModel?.modelId || resolvedModel?.modelId || targetAgent.model?.modelId || 'default',
          usage: turnTokenUsage,
        });

        const finalConversation: OrgConversation = {
          ...interimConversation,
          summary: finalContent.slice(0, 80),
          departmentId: isCeoDirective ? undefined : activeDept?.id || interimConversation.departmentId,
          targetNodeId: isCeoDirective ? 'root-ceo' : activeDept?.id || interimConversation.targetNodeId,
          projectId: isCeoDirective ? undefined : activeProject?.id,
          teamId: isCeoDirective ? undefined : turnConversation?.teamId || activeProject?.teamIds?.[0],
          // Compaction clears the backend session so the next turn starts fresh
          // seeded only with the concise summary, releasing accumulated context tokens.
          backendConversationId: isCompactTurn
            ? undefined
            : lastBackendConvId || interimConversation.backendConversationId || turnConversation?.backendConversationId,
          tokenUsage: turnTokenUsage,
          turnsTokenUsage: updatedTurnsTokenUsage,
          cumulativeTokenUsage: updatedCumulativeTokenUsage,
          ...(updatedContextLimit !== undefined ? { contextLimit: updatedContextLimit } : {}),
          ...(updatedTokensSaved > 0 ? { tokensSaved: updatedTokensSaved } : {}),
          messages: [...nextMessages, ...(createdEntitiesMsg ? [createdEntitiesMsg] : []), agentMessage],
        };
        saveTurnConversation(finalConversation);
        if (isHaltedMessage(agentMessage)) {
          scheduleAutoResume(finalConversation);
        } else {
          autoResumeAttemptsRef.current[targetConvId] = 0;
          Message.success(
            t('team.organization.responseReceived', {
              defaultValue: 'Response received from {{agent}}',
              agent: targetAgent.name,
            })
          );
        }
      } catch (err) {
        if (abortController.signal.aborted) {
          // User stopped execution, don't show error
          return;
        }
        const errorMsg: OrgConversationMessage = {
          id: `msg-${Date.now()}-err`,
          sender: targetAgent.name,
          role: 'system',
          content: `${t('team.organization.halted', { defaultValue: 'Halted:' })} ${err instanceof Error ? err.message : String(err)}`,
          timestamp: Date.now(),
        };
        const failedConversation: OrgConversation = {
          ...interimConversation,
          backendConversationId:
            lastBackendConvId || interimConversation.backendConversationId || turnConversation?.backendConversationId,
          messages: [...nextMessages, errorMsg],
        };
        saveTurnConversation(failedConversation);
        setErrorState({ message: err instanceof Error ? err.message : String(err), threadId: targetConvId });
        scheduleAutoResume(failedConversation);
        // No error toast - error shown inline in thread
      } finally {
        setConversationWorking(targetConvId, false);
        publishChatTurn(targetConvId);
        updateNodeStatus(targetAgent.id, 'recently_finished');
        setTimeout(() => updateNodeStatus(targetAgent.id, 'idle'), 3000);
      }
    },
    [
      activeScope,
      getCliLabel,
      selectedAssistantId,
      nativeModel,
      effectiveDraftModel,
      effectiveDraftThoughtLevel,
      effectiveSideBySide,
      isDocked,
      isSideBySidePane,
      onConversationCreated,
      selectedConversationId,
      activeConversation,
      activeChatTarget,
      activeTargetAgent,
      activeProject,
      activeTeam,
      activeDept,
      activeWorkspacePath,
      activeWorkspacePaths,
      currentTargetAgent,
      currentAgentModel,
      firstAvailableConfiguredModel,
      projects,
      hierarchy,
      addDepartment,
      addSubTeam,
      addOrgProject,
      addTeamMember,
      addOrgConversation,
      setSelectedConversationId,
      setConversationWorking,
      touchNodeActivity,
      updateNodeStatus,
      isHaltedMessage,
      autoResumeOnError,
      t,
    ]
  );

  const retryExecution = useCallback(
    async (conversation = activeConversation) => {
      if (!conversation || showWorking) return;
      const lastUserMsg =
        findLastSubstantiveUserMessage(conversation.messages) ??
        [...conversation.messages].toReversed().find((m) => m.role === 'user');
      if (!lastUserMsg) return;
      const messagesWithoutError = conversation.messages.filter((m) => !isHaltedMessage(m));
      const latestSwitchIndex = messagesWithoutError.findLastIndex((message) => message.cliSwitch);
      const retryOnNewRuntime =
        latestSwitchIndex > messagesWithoutError.indexOf(lastUserMsg) ||
        conversation.assistantModel?.modelId !== lastUserMsg.assistantModel?.modelId ||
        conversation.assistantModel?.providerId !== lastUserMsg.assistantModel?.providerId ||
        conversation.assistantThoughtLevel !== lastUserMsg.assistantThoughtLevel;
      await executeTurn(
        lastUserMsg.content,
        retryOnNewRuntime ? undefined : lastUserMsg,
        messagesWithoutError,
        false,
        lastUserMsg.files,
        conversation
      );
    },
    [activeConversation, showWorking, isHaltedMessage, executeTurn]
  );

  const switchCliAndRetry = (assistantId?: string) => {
    const updated = selectCli(assistantId);
    if (updated) void retryExecution(updated);
  };

  const resumeExecution = useCallback(async () => {
    if (!activeConversation || isExecuting) return;
    const lastTaskMsg = findLastSubstantiveUserMessage(activeConversation.messages);
    if (!lastTaskMsg) return;
    setErrorState(null);
    const messagesWithoutError = activeConversation.messages.filter((m) => !isHaltedMessage(m));
    const resumePrompt = buildResumePromptWithContext('Resume', activeConversation.messages);
    addOrgConversation({
      ...activeConversation,
      messages: messagesWithoutError,
    });
    const latestSwitchIndex = messagesWithoutError.findLastIndex((message) => message.cliSwitch);
    const resumeOnNewRuntime =
      latestSwitchIndex > messagesWithoutError.indexOf(lastTaskMsg) ||
      activeConversation.assistantModel?.modelId !== lastTaskMsg.assistantModel?.modelId ||
      activeConversation.assistantModel?.providerId !== lastTaskMsg.assistantModel?.providerId ||
      activeConversation.assistantThoughtLevel !== lastTaskMsg.assistantThoughtLevel;
    await executeTurn(
      resumePrompt,
      resumeOnNewRuntime ? undefined : lastTaskMsg,
      messagesWithoutError,
      false,
      lastTaskMsg.files
    );
  }, [activeConversation, isExecuting, isHaltedMessage, addOrgConversation, executeTurn]);

  const clearActiveOrgConversation = useCallback(() => {
    if (!activeConversation) return;
    addOrgConversation({
      ...activeConversation,
      messages: [],
      summary: '',
      backendConversationId: undefined,
      tokenUsage: undefined,
      turnsTokenUsage: undefined,
      cumulativeTokenUsage: undefined,
      contextLimit: undefined,
      tokensSaved: undefined,
      timestamp: Date.now(),
    });
    setErrorState(null);
    Message.success(t('messages.slash.cleared', { defaultValue: 'Conversation cleared' }));
  }, [activeConversation, addOrgConversation, t]);

  const handleSendMessage = useCallback(
    async (overridePrompt?: string) => {
      const rawPrompt = typeof overridePrompt === 'string' ? overridePrompt : inputPrompt;
      if (
        (!rawPrompt.trim() && !attachments.files.length) ||
        attachments.isPasting ||
        isExecuting ||
        !currentAgentModel ||
        pendingModelUpdates.current.has(currentTargetAgent.id)
      )
        return;
      const prompt = rawPrompt.trim();
      if (typeof overridePrompt !== 'string') {
        setInputPrompt('');
      }

      if (/^\/clear$/i.test(prompt)) {
        attachments.clear();
        clearActiveOrgConversation();
        return;
      }

      if (/^\/new$/i.test(prompt)) {
        attachments.clear();
        handleNewConversation();
        return;
      }

      const memberKey = `org:${currentTargetAgent.id}`;
      const memberName = currentTargetAgent.name;

      const previous = activeConversation?.messages.at(-1);
      const retry =
        (previous?.role === 'assistant' || previous?.role === 'ceo') && isTeamConfigRetry(prompt, previous.content);
      const request: AdminRequest | false | undefined =
        !attachments.files.length && (retry ? { review: true, teamEditor: 'open' } : parseTeamAdmin(prompt));
      if (request) {
        if (isCeoChat && request.assignments) {
          const result = await applyCliPrompt(t, request).catch(() => t('team.configModal.capacity.failed'));
          const now = Date.now();
          if (activeConversation) {
            addOrgConversation({
              ...activeConversation,
              timestamp: now,
              messages: [
                ...activeConversation.messages,
                { id: 'msg-' + now + '-u', sender: 'User', role: 'user', content: prompt, timestamp: now },
                { id: 'msg-' + now + '-a', sender: memberName, role: 'assistant', content: result, timestamp: now },
              ],
            });
          } else Message.info(result);
          return;
        }
        if (isCeoChat && request.teamEditor) {
          setCeoProposal(request.proposal ?? '');
          return;
        }
        const id =
          activeConversation?.backendTeamId ||
          activeProject?.backendTeamId ||
          activeTeam?.backendTeamId ||
          (!activeProject && !activeTeam && !isCeoChat ? activeDept?.backendTeamId : undefined);
        const departments = isCeoChat ? hierarchy.departments : activeDept ? [activeDept] : [];
        const ids = id
          ? [id]
          : activeProject || activeTeam
            ? []
            : departments.flatMap((d) => d.teams.flatMap((team) => (team.backendTeamId ? [team.backendTeamId] : [])));
        const self =
          activeTeam && currentTargetAgent.id !== activeTeam.teamLeadAgent.id ? currentTargetAgent : undefined;
        if (activeTeam && !self && !isCeoChat && teamMembers.length > 1 && request.teamEditor) {
          const last = getMemberConversation(currentTargetAgent).messages.findLast(
            (m) => m.role === 'assistant' && isTeamProposal(m.content)
          );
          setTeamProposal((request.teamEditor === 'retry' ? last?.content : request.proposal) ?? '');
          return;
        }
        await showAdmin(t, self && !self.backendSlotId ? [] : ids, request, true, self?.backendSlotId);
        return;
      }
      if (/^\/remember(?:\s+|$)/i.test(prompt)) {
        attachments.clear();
        const extracted = extractRectifications(prompt);
        if (extracted.length > 0) {
          saveMemberRectifications({ memberKey, memberName, rules: extracted });
          Message.success(
            t('messages.memory.saved', {
              name: memberName,
              defaultValue: `Saved to ${memberName}'s memory`,
            })
          );
        } else {
          Message.info(
            t('messages.memory.usage', {
              defaultValue: 'Usage: /remember <rule or correction to save>',
            })
          );
        }
        return;
      }

      if (/^\/forget(?:\s+|$)/i.test(prompt)) {
        attachments.clear();
        const targetRule = prompt.replace(/^\/forget\s*/i, '').trim();
        if (targetRule) {
          const removed = removeMemberRectification({ memberKey, memberName, rule: targetRule });
          Message.info(
            removed
              ? t('messages.memory.removed', {
                  name: memberName,
                  defaultValue: `Removed rule from ${memberName}'s memory`,
                })
              : t('messages.memory.notFound', {
                  defaultValue: 'No matching remembered rule found',
                })
          );
        } else {
          const count = clearMemberRectifications({ memberKey, memberName });
          Message.success(
            count > 0
              ? t('messages.memory.cleared', {
                  name: memberName,
                  defaultValue: `Cleared ${memberName}'s remembered rules`,
                })
              : t('messages.memory.empty', {
                  defaultValue: 'No remembered rules to clear',
                })
          );
        }
        return;
      }

      let finalPrompt = expandAntigravitySlashCommand(prompt);
      const isCompactCommand = /^\/compact(?:\s+([\s\S]*))?$/i.test(prompt);
      if (isCompactCommand) {
        const extra = prompt.replace(/^\/compact\s*/i, '').trim();
        finalPrompt = extra
          ? `Summarize our conversation so far concisely (decisions, current state, pending work) with focus on: ${extra}`
          : 'Summarize our conversation so far concisely (key decisions, files touched, current state, and next steps) so we can continue cleanly with compact context.';
      }

      attachments.clear();
      await executeTurn(finalPrompt, undefined, undefined, false, attachments.files, undefined, isCompactCommand);
    },
    [
      inputPrompt,
      isExecuting,
      currentAgentModel,
      currentTargetAgent.id,
      currentTargetAgent.name,
      currentTargetAgent,
      activeProject,
      activeTeam,
      activeDept,
      isCeoChat,
      hierarchy,
      activeConversation,
      addOrgConversation,
      clearActiveOrgConversation,
      teamMembers.length,
      getMemberConversation,
      executeTurn,
      attachments,
      t,
    ]
  );

  const { getConversationSavings } = useTokenOptimization();
  const orgLedgerTokensSaved = activeConversation
    ? Math.max(
        activeConversation.tokensSaved ?? 0,
        getConversationSavings(activeConversation.id) +
          (activeConversation.backendConversationId
            ? getConversationSavings(activeConversation.backendConversationId)
            : 0)
      )
    : 0;

  useAutoCompaction({
    scope: 'organization',
    conversationId: activeConversation?.id,
    tokenUsage: activeTurn?.tokenUsage ?? activeConversation?.tokenUsage ?? null,
    contextLimit: activeTurn?.contextLimit ?? activeConversation?.contextLimit ?? 0,
    turnCount: Object.keys(activeConversation?.turnsTokenUsage ?? {}).length,
    isBusy: showWorking,
    onTriggerCompact: async () => {
      await handleSendMessage('/compact');
    },
  });

  const orgSlashCommands = useMemo<SlashCommandItem[]>(
    () => [
      {
        name: 'clear',
        description: t('messages.slash.clear', { defaultValue: 'Clear conversation context and start fresh' }),
        kind: 'builtin',
        source: 'builtin',
        selectionBehavior: 'execute',
      },
      {
        name: 'new',
        description: t('messages.slash.newChat', { defaultValue: 'Start a new conversation' }),
        kind: 'builtin',
        source: 'builtin',
        selectionBehavior: 'execute',
      },
      {
        name: 'compact',
        description: t('messages.slash.compact', { defaultValue: 'Summarize and compact conversation context' }),
        kind: 'builtin',
        source: 'builtin',
        selectionBehavior: 'insert',
      },
      {
        name: 'remember',
        description: t('messages.slash.remember', {
          defaultValue: 'Save a correction or preference to this member’s permanent memory',
        }),
        kind: 'builtin',
        source: 'builtin',
        selectionBehavior: 'insert',
      },
      ...getAntigravitySlashCommands(t),
    ],
    [t]
  );

  const orgSlashController = useSlashCommandController({
    input: inputPrompt,
    commands: orgSlashCommands,
    onExecuteBuiltin: (name) => {
      setInputPrompt('');
      if (name === 'clear') {
        clearActiveOrgConversation();
      } else if (name === 'new') {
        handleNewConversation();
      }
    },
    onSelectTemplate: (name) => {
      setInputPrompt(`/${name} `);
    },
  });

  const orgSlashMenuItems = useMemo<SlashCommandMenuItem[]>(
    () =>
      orgSlashController.filteredCommands.map((command) => ({
        key: command.name,
        label: `/${command.name}`,
        description: command.description,
        badge: command.hint,
        highlightIndices: orgSlashController.query
          ? getFuzzyMatchIndices(command.name, orgSlashController.query)?.map((index) => index + 1)
          : undefined,
      })),
    [orgSlashController.filteredCommands, orgSlashController.query]
  );

  const { compositionHandlers, createKeyDownHandler } = useCompositionInput();
  const baseHandleKeyDown = createKeyDownHandler(
    () => void handleSendMessage(),
    (event) => continueNumberedList(event, handleInputChange)
  );
  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (orgSlashController.onKeyDown(event)) {
      return;
    }
    baseHandleKeyDown(event);
  };

  const handleQuickPrompt = (text: string) => {
    setInputPrompt(text);
  };

  const handleNewConversation = () => {
    if (!activeProject && !isCeoChat && activeConversation?.type === 'agent_direct' && activeTargetAgent) {
      const isDeptHead = Boolean(activeDept && activeDept.departmentCeoAgent?.id === activeTargetAgent.id);
      const newConvId = isDeptHead
        ? `conv-dept-${activeDept!.id}-${Date.now()}`
        : `conv-direct-${activeTargetAgent.id}-${Date.now()}`;
      addOrgConversation({
        ...newChatRuntime(activeConversation, activeTargetAgent),
        id: newConvId,
        title: `Chat with ${activeTargetAgent.name}`,
        type: 'agent_direct',
        departmentId: activeDept?.id,
        sourceNodeId: activeTeam?.id || activeDept?.id || 'root-ceo',
        targetNodeId: isDeptHead ? activeDept!.id : activeTargetAgent.id,
        projectId: activeProject?.id,
        teamId: activeTeam?.id || activeProject?.teamIds?.[0],
        targetAgentId: activeTargetAgent.id,
        targetRole: activeTargetAgent.role,
        targetAgentName: activeTargetAgent.name,
        targetAgentModel: activeTargetAgent.model,
        timestamp: Date.now(),
        summary: '',
        messages: [],
      });
      selectConversationInView(newConvId);
      setInputPrompt('');
      setDraftsByThreadId((prev) => {
        const next = { ...prev };
        delete next[newConvId];
        return next;
      });
      return;
    }
    if (activeProject) {
      if (isDocked) return;
      void openProjectTeamChat(
        activeProject.id,
        true,
        undefined,
        effectiveSideBySide ? activeConversation?.id : undefined
      ).catch((error: unknown) => {
        Message.error(t('team.organization.openChatFailed', { error: String(error) }));
      });
      return;
    }
    if (activeTeam) {
      const newConvId = `conv-team-${activeTeam.id}-${Date.now()}`;
      addOrgConversation({
        ...newChatRuntime(activeConversation, activeTeam.teamLeadAgent),
        id: newConvId,
        title: `${activeTeam.name} - Chat`,
        type: 'team_execution',
        sourceNodeId: activeTeam.id,
        targetNodeId: activeTeam.id,
        teamId: activeTeam.id,
        timestamp: Date.now(),
        summary: '',
        messages: [],
      });
      selectConversationInView(newConvId);
      setInputPrompt('');
      setDraftsByThreadId((prev) => {
        const next = { ...prev };
        delete next[newConvId];
        return next;
      });
      return;
    }
    // New CEO chat
    const newConvId = `conv-ceo-${Date.now()}`;
    const rootCeoAgent = hierarchy.rootCeo.ceoAgent;
    addOrgConversation({
      ...newChatRuntime(activeConversation, rootCeoAgent),
      id: newConvId,
      title: t('team.organization.newCeoChat', { defaultValue: 'New CEO Chat' }),
      type: 'ceo_directive',
      sourceNodeId: 'root-ceo',
      targetNodeId: 'root-ceo',
      targetAgentId: rootCeoAgent?.id,
      targetAgentName: rootCeoAgent?.name,
      targetRole: rootCeoAgent?.role,
      targetAgentModel: rootCeoAgent?.model,
      timestamp: Date.now(),
      summary: '',
      messages: [],
    });
    selectConversationInView(newConvId);
    setInputPrompt('');
    setDraftsByThreadId((prev) => {
      const next = { ...prev };
      delete next[newConvId];
      return next;
    });
  };

  const placeholderText = isCeoChat
    ? t('team.organization.tellRootCeoPlaceholder', { defaultValue: 'Tell your Root CEO what you want done...' })
    : activeProject
      ? t('team.organization.messageProjectPlaceholder', {
          defaultValue: 'Message {{name}}...',
          name: activeProject.name,
        })
      : activeTeam
        ? `Message ${/^aion(\s*|-)?cli$/i.test(activeTeam.teamLeadAgent.name.trim()) ? 'Shiraj CLI' : activeTeam.teamLeadAgent.name} for ${activeTeam.name} (${currentAgentModel?.modelName || currentAgentModel?.modelId || 'Default Model'})...`
        : activeTargetAgent
          ? `Message ${/^aion(\s*|-)?cli$/i.test(activeTargetAgent.name.trim()) ? 'Shiraj CLI' : activeTargetAgent.name} directly (${currentAgentModel?.modelName || currentAgentModel?.modelId || 'Default Model'})...`
          : `Direct Root CEO (${currentAgentModel?.modelName || currentAgentModel?.modelId || 'Default Model'}) - issue strategic directives or manage structure...`;

  const runStatus: 'idle' | 'running' | 'error' = showWorking ? 'running' : errorState ? 'error' : 'idle';
  const runStatusLabel =
    runStatus === 'running'
      ? t('team.organization.statusRunning', { defaultValue: 'Running' })
      : runStatus === 'error'
        ? t('team.organization.statusError', { defaultValue: 'Error' })
        : t('team.organization.statusIdle', { defaultValue: 'Idle' });

  const [rightSiderCollapsed, setRightSiderCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('org:right-sider-collapsed') !== 'false';
    } catch {
      return true;
    }
  });

  const togglePaneWorkspace = useCallback(() => {
    setRightSiderCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('org:right-sider-collapsed', String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (isDocked) return;
    const handleWorkspaceToggle = (event: Event) => {
      event.preventDefault();
      togglePaneWorkspace();
    };
    window.addEventListener(WORKSPACE_TOGGLE_EVENT, handleWorkspaceToggle);
    return () => {
      window.removeEventListener(WORKSPACE_TOGGLE_EVENT, handleWorkspaceToggle);
    };
  }, [isDocked, togglePaneWorkspace]);

  useEffect(() => {
    if (isDocked) return;
    dispatchWorkspaceStateEvent(rightSiderCollapsed);
  }, [isDocked, rightSiderCollapsed]);

  useEffect(() => {
    if (isDocked) return;
    return () => {
      dispatchWorkspaceStateEvent(true);
    };
  }, [isDocked]);

  const isTeamChat = !isCeoChat && Boolean(activeTeam) && teamMembers.length > 1;
  const memberTabsRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (isTeamChat) return;
    const tabs = memberTabsRef.current;
    const active = tabs?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!tabs || !active) return;
    const bounds = tabs.getBoundingClientRect();
    const item = active.getBoundingClientRect();
    if (item.left < bounds.left || item.right > bounds.right) {
      tabs.scrollLeft += item.left - bounds.left;
    }
  }, [focusedId, effectiveSideBySide, isTeamChat, unifiedSearchQuery]);
  const headerMember = directMode === 'single' ? focusedMember : currentTargetAgent;
  const headerTitle =
    activeConversation?.type === 'agent_direct' || headerMember.id !== currentTargetAgent.id
      ? headerMember.name
      : activeProject?.name || headerMember.name;

  useLayoutEffect(() => {
    const shell = directShellRef.current;
    if (!expanded || !shell) return;
    const pane = shell.closest('[data-chat-pane]') ?? shell;
    pane.classList.add(teamChatStyles.expandedPane);
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) setExpanded(false);
    };
    document.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('keydown', onEscape);
      pane.classList.remove(teamChatStyles.expandedPane);
    };
  }, [expanded, isTeamChat, activeConversation?.id]);
  const workingConversationIdSet = useMemo(() => new Set(workingConversationIds), [workingConversationIds]);

  const activeEntityHistoryFilter = useMemo<EntityHistoryFilter | null>(() => {
    if (isCeoChat) {
      return { kind: 'ceo', agentId: hierarchy.rootCeo.ceoAgent?.id };
    }
    if (activeProject) {
      return { kind: 'project', projectId: activeProject.id };
    }
    if (activeTeam) {
      return {
        kind: 'team',
        teamId: activeTeam.id,
        projectId: activeProject?.id,
        departmentId: activeDept?.id,
      };
    }
    if (
      activeDept &&
      (!activeTargetAgent ||
        activeTargetAgent.id === activeDept.departmentCeoAgent?.id ||
        activeTargetAgent.role === 'department_head')
    ) {
      return {
        kind: 'department',
        departmentId: activeDept.id,
        headAgentId: activeDept.departmentCeoAgent?.id,
      };
    }
    if (activeTargetAgent) {
      return {
        kind: 'member',
        agentId: activeTargetAgent.id,
        canonicalAgentId: activeTargetAgent.canonicalAgentId,
      };
    }
    return null;
  }, [isCeoChat, hierarchy.rootCeo.ceoAgent?.id, activeProject, activeTeam, activeDept, activeTargetAgent]);

  const activeEntityHistoryItems = useMemo(() => {
    const filtered = activeEntityHistoryFilter
      ? filterOrgConversationsForEntity(conversations, activeEntityHistoryFilter)
      : conversations;
    return toChatHistoryItems(filtered, {
      activeConversationId: activeConversation?.id,
      workingConversationIds: workingConversationIdSet,
      untitledLabel: t('team.history.untitled', { defaultValue: 'Untitled chat' }),
    });
  }, [activeEntityHistoryFilter, conversations, activeConversation?.id, workingConversationIdSet, t]);

  const getMemberHistoryItems = useCallback(
    (member: OrgAgentMember) => {
      const filtered = filterOrgConversationsForEntity(conversations, {
        kind: 'member',
        agentId: member.id,
        canonicalAgentId: member.canonicalAgentId,
        teamId: activeTeam?.id,
        slotId: member.backendSlotId,
      });
      return toChatHistoryItems(filtered, {
        activeConversationId: activeConversation?.id,
        workingConversationIds: workingConversationIdSet,
        untitledLabel: t('team.history.untitled', { defaultValue: 'Untitled chat' }),
      });
    },
    [conversations, activeTeam?.id, activeConversation?.id, workingConversationIdSet, t]
  );

  const handleSelectHistoryConversation = useCallback(
    (convId: string) => {
      selectConversationInView(convId);
      if (!effectiveSideBySide && orgViewMode !== 'split') setOrgViewMode('chat');
    },
    [selectConversationInView, effectiveSideBySide, orgViewMode, setOrgViewMode]
  );

  if (isTeamChat && activeTeam) {
    return (
      <div className={teamChatStyles.workspaceShell}>
        <OrgTeamChatHeader
          onToggleWorkspace={togglePaneWorkspace}
          workspaceOpen={!rightSiderCollapsed}
          team={activeTeam}
          departmentName={activeDept?.name}
          members={teamMembers}
          activeMemberId={currentMember?.id || teamMembers[0].id}
          viewMode={teamViewMode}
          onChangeViewMode={setTeamViewMode}
          onSelectMember={handleSelectMemberTab}
          onOpenFolder={() => void handleOpenWorkspaceFolder()}
          workspacePath={activeWorkspacePath}
          onNewConversation={handleNewConversation}
          onOpenCanvas={() => setOrgViewMode(orgViewMode === 'split' ? 'chat' : 'split')}
          isCanvasOpen={orgViewMode === 'split'}
          onEditMember={(m) => setEditingMember(m)}
          onOpenConfigModal={() => setTeamProposal('')}
          historyItems={activeEntityHistoryItems}
          activeHistoryId={activeConversation?.id}
          onSelectHistory={handleSelectHistoryConversation}
        />

        <div className='relative flex flex-1 h-full w-full overflow-hidden min-h-0'>
          {teamViewMode === 'board' ? (
            <OrgMemberBoard
              members={teamMembers}
              conversationFor={getMemberConversation}
              teamId={activeTeam.id}
              working={(member) => Boolean(executingMemberIds[member.id])}
              onSelect={handleSelectMemberTab}
            />
          ) : teamViewMode === 'single' || teamMembers.length <= 1 ? (
            <div className='relative flex-1 h-full w-full min-w-0'>
              {hasPrev && (
                <Tooltip
                  content={`${t('team.prevMember', { defaultValue: 'Previous member' })} (Alt+←)`}
                  position='right'
                >
                  <div
                    className='absolute start-8px top-1/2 -translate-y-1/2 h-36px w-36px z-20 flex items-center justify-center cursor-pointer group select-none'
                    style={{
                      background: 'linear-gradient(90deg, var(--org-chat-edge, var(--color-bg-1)) 40%, transparent)',
                    }}
                    onClick={scrollToPrev}
                  >
                    <div className='w-32px h-32px rounded-full flex items-center justify-center transition-transform duration-150 group-hover:scale-110 bg-[var(--color-bg-3)] border border-[var(--color-border-2)] text-t-primary shadow-sm'>
                      <Left size={18} theme='outline' fill='currentColor' />
                    </div>
                  </div>
                </Tooltip>
              )}

              {teamMembers.map((member) => {
                const isCurrent = member.id === currentMember?.id;
                const isLeader = member.id === activeTeam.teamLeadAgent.id;
                const isHr = member.id === activeTeam.hrCoordinatorAgent?.id;
                const conv = getMemberConversation(member);

                return (
                  <div
                    key={member.id}
                    className='h-full w-full flex flex-col min-w-0'
                    style={{ display: isCurrent ? 'flex' : 'none' }}
                  >
                    <OrgTeamChatSlot
                      member={member}
                      team={activeTeam}
                      workspacePath={activeWorkspacePath}
                      departmentName={activeDept?.name}
                      conversation={conv}
                      isLeader={isLeader}
                      isHr={isHr}
                      isActive={isCurrent}
                      onActivateVoice={() => setActiveMemberId(member.id)}
                      isFullscreen={true}
                      isExecuting={Boolean(executingMemberIds[member.id])}
                      isChangingModel={changingModelIds.includes(member.id)}
                      liveStepText={memberLiveSteps[member.id]}
                      liveToolMessages={memberLiveTools[member.id]}
                      streamingContent={memberStreaming[member.id]}
                      onToggleFullscreen={() => setTeamViewMode('parallel')}
                      onSendMessage={(text, files) => handleSendMemberMessage(member, text, files)}
                      currentAssistantId={resolveMemberCliAssistantId(member)}
                      onSelectCli={(assistantId) => handleSelectMemberCli(member, assistantId)}
                      onSelectModel={(model) => void handleSelectChatModel(member, conv, model)}
                      onSelectCreatedEntity={handleSelectCreatedEntity}
                      onEditTeammate={(m) => setEditingMember(m)}
                      onOpenKnowledge={(m) => setKnowledgeMember(m)}
                      historyItems={getMemberHistoryItems(member)}
                      activeHistoryId={conv.id}
                      onSelectHistory={handleSelectHistoryConversation}
                    />
                  </div>
                );
              })}

              {hasNext && (
                <Tooltip content={`${t('team.nextMember', { defaultValue: 'Next member' })} (Alt+→)`} position='left'>
                  <div
                    className='absolute end-8px top-1/2 -translate-y-1/2 h-36px w-36px z-20 flex items-center justify-center cursor-pointer group select-none'
                    style={{
                      background: 'linear-gradient(270deg, var(--org-chat-edge, var(--color-bg-1)) 40%, transparent)',
                    }}
                    onClick={scrollToNext}
                  >
                    <div className='w-32px h-32px rounded-full flex items-center justify-center transition-transform duration-150 group-hover:scale-110 bg-[var(--color-bg-3)] border border-[var(--color-border-2)] text-t-primary shadow-sm'>
                      <Right size={18} theme='outline' fill='currentColor' />
                    </div>
                  </div>
                </Tooltip>
              )}
            </div>
          ) : (
            <div className='relative flex-1 h-full w-full min-w-0 overflow-hidden'>
              {canScrollParallelLeft && (
                <Tooltip content={`${t('team.scrollLeft', { defaultValue: 'Scroll left' })} (Alt+←)`} position='right'>
                  <div
                    className='absolute start-8px top-1/2 -translate-y-1/2 h-36px w-36px z-20 flex items-center justify-center cursor-pointer group select-none pointer-events-auto'
                    style={{
                      background: 'linear-gradient(90deg, var(--org-chat-edge, var(--color-bg-1)) 35%, transparent)',
                    }}
                    onClick={() => scrollParallel('left')}
                  >
                    <div className='w-32px h-32px rounded-full flex items-center justify-center transition-transform duration-150 group-hover:scale-110 bg-[var(--color-bg-3)] border border-[var(--color-border-2)] text-t-primary shadow-md'>
                      <Left size={18} theme='outline' fill='currentColor' />
                    </div>
                  </div>
                </Tooltip>
              )}

              <div
                ref={teamScrollContainerRef}
                data-testid='org-team-columns-scroll'
                data-view={teamViewMode}
                className={classNames(
                  teamChatStyles.columns,
                  teamChatStyles.scrollSurface,
                  'flex h-full w-full overflow-x-auto overflow-y-hidden'
                )}
                style={{ scrollSnapType: 'x proximity' }}
              >
                {(() => {
                  const isActiveOnlyTeamView = teamViewMode === 'active';
                  const visibleMemberIds = isActiveOnlyTeamView
                    ? new Set(
                        teamMembers
                          .filter(
                            (m) =>
                              m.id === activeTeam.teamLeadAgent.id ||
                              m.id === currentMember?.id ||
                              Boolean(executingMemberIds[m.id]) ||
                              m.status === 'working'
                          )
                          .map((m) => m.id)
                      )
                    : null;
                  const visibleCount = visibleMemberIds ? visibleMemberIds.size : teamMembers.length;
                  const lastVisibleMemberId = visibleMemberIds
                    ? [...teamMembers].toReversed().find((m) => visibleMemberIds.has(m.id))?.id
                    : teamMembers[teamMembers.length - 1]?.id;

                  return teamMembers.map((member) => {
                    const isLeader = member.id === activeTeam.teamLeadAgent.id;
                    const isHr = member.id === activeTeam.hrCoordinatorAgent?.id;
                    const isVisibleInActive = !visibleMemberIds || visibleMemberIds.has(member.id);
                    const isLast = member.id === lastVisibleMemberId;
                    const conv = getMemberConversation(member);

                    return (
                      <ResizableChatPane
                        key={member.id}
                        initialWidth={380}
                        minWidth={isActiveOnlyTeamView && visibleCount === 1 ? 0 : visibleCount <= 2 ? 300 : 380}
                        resizable={!isLast && isVisibleInActive}
                        paneRef={(el) => {
                          memberSlotRefs.current[member.id] = el;
                        }}
                        data-slot-id={member.id}
                        className={classNames(teamChatStyles.column, 'relative h-full flex flex-col', {
                          'border-r border-[var(--color-border-2)]': !isLast && isVisibleInActive,
                        })}
                        style={
                          isActiveOnlyTeamView
                            ? isVisibleInActive
                              ? visibleCount === 1
                                ? { flex: '1 1 0' }
                                : { scrollSnapAlign: 'start' }
                              : { display: 'none' }
                            : { scrollSnapAlign: 'start' }
                        }
                      >
                        <OrgTeamChatSlot
                          member={member}
                          team={activeTeam}
                          workspacePath={activeWorkspacePath}
                          departmentName={activeDept?.name}
                          conversation={conv}
                          isLeader={isLeader}
                          isHr={isHr}
                          isActive={member.id === currentMember?.id}
                          onActivateVoice={() => setActiveMemberId(member.id)}
                          isFullscreen={false}
                          isExecuting={Boolean(executingMemberIds[member.id])}
                          isChangingModel={changingModelIds.includes(member.id)}
                          liveStepText={memberLiveSteps[member.id]}
                          liveToolMessages={memberLiveTools[member.id]}
                          streamingContent={memberStreaming[member.id]}
                          onToggleFullscreen={() => {
                            setActiveMemberId(member.id);
                            setTeamViewMode('single');
                          }}
                          onSendMessage={(text, files) => handleSendMemberMessage(member, text, files)}
                          currentAssistantId={resolveMemberCliAssistantId(member)}
                          onSelectCli={(assistantId) => handleSelectMemberCli(member, assistantId)}
                          onSelectModel={(model) => void handleSelectChatModel(member, conv, model)}
                          onSelectCreatedEntity={handleSelectCreatedEntity}
                          onEditTeammate={(m) => setEditingMember(m)}
                          onOpenKnowledge={(m) => setKnowledgeMember(m)}
                          historyItems={getMemberHistoryItems(member)}
                          activeHistoryId={conv.id}
                          onSelectHistory={handleSelectHistoryConversation}
                        />
                      </ResizableChatPane>
                    );
                  });
                })()}
              </div>

              {canScrollParallelRight && (
                <Tooltip content={`${t('team.scrollRight', { defaultValue: 'Scroll right' })} (Alt+→)`} position='left'>
                  <div
                    className='absolute end-8px top-1/2 -translate-y-1/2 h-36px w-36px z-20 flex items-center justify-center cursor-pointer group select-none pointer-events-auto'
                    style={{
                      background: 'linear-gradient(270deg, var(--org-chat-edge, var(--color-bg-1)) 35%, transparent)',
                    }}
                    onClick={() => scrollParallel('right')}
                  >
                    <div className='w-32px h-32px rounded-full flex items-center justify-center transition-transform duration-150 group-hover:scale-110 bg-[var(--color-bg-3)] border border-[var(--color-border-2)] text-t-primary shadow-md'>
                      <Right size={18} theme='outline' fill='currentColor' />
                    </div>
                  </div>
                </Tooltip>
              )}
            </div>
          )}
          <OrgChatRightSidebar
            collapsed={rightSiderCollapsed}
            onToggle={togglePaneWorkspace}
            workspacePath={activeWorkspacePath}
            agentName={currentMember?.name || activeTeam.name}
            agentRole={currentMember?.title || currentMember?.role}
            departmentName={activeDept?.name}
            teamName={activeTeam.name}
            projectName={activeProject?.name}
            isCeoChat={false}
            onOpenWorkspaceFolder={() => void handleOpenWorkspaceFolder()}
            onOpenKnowledge={currentMember ? () => setKnowledgeMember(currentMember) : undefined}
            onEditTeammate={currentMember ? () => setEditingMember(currentMember) : undefined}
          />
        </div>

        <OrgMasterFolderModal visible={isMasterModalOpen} onClose={() => setIsMasterModalOpen(false)} />

        {teamProposal !== undefined && (
          <OrgTeamConfigModal
            visible
            proposal={teamProposal}
            team={activeTeam}
            members={teamMembers}
            getMemberConversation={getMemberConversation}
            onApplyModel={handleSelectChatModel}
            onApplySessionMode={handleApplyMemberSessionMode}
            onApplyCli={async (member, conv, nextCli) => {
              const isProviderBacked = nextCli.backendKey === 'settings' || nextCli.backendKey === 'aionrs';
              updateMember(member.id, {
                assistant_backend: nextCli.backendKey,
                executionEngine: isProviderBacked
                  ? 'settings'
                  : (nextCli.backendKey as OrgAgentMember['executionEngine']),
                ...(nextCli.assistantId
                  ? {
                      permanentCli: {
                        ...member.permanentCli,
                        assistantId: nextCli.assistantId,
                        backend: nextCli.backendKey,
                        ...(nextCli.model?.modelId ? { model: nextCli.model.modelId } : {}),
                        ...(nextCli.model?.providerId ? { providerId: nextCli.model.providerId } : {}),
                      },
                    }
                  : {}),
                ...(nextCli.model ? { model: nextCli.model } : {}),
                ...(nextCli.mode ? { sessionMode: nextCli.mode } : {}),
              });
              const targetConv = conv ?? getMemberConversation(member);
              if (nextCli.assistantId) {
                const previousAssistantId = targetConv.assistantId || resolveMemberCliAssistantId(member);
                const switched = applyCliSwitch(targetConv, {
                  assistantId: nextCli.assistantId,
                  from: getCliLabel(previousAssistantId),
                  to: nextCli.label || getCliLabel(nextCli.assistantId),
                });
                const finalConv = nextCli.model ? { ...switched, assistantModel: nextCli.model } : switched;
                if (finalConv !== targetConv) {
                  addOrgConversation(finalConv);
                }
              }
            }}
            onClose={() => setTeamProposal(undefined)}
          />
        )}

        {editingMember && (
          <OrgEntityEditModal
            visible={Boolean(editingMember)}
            entity='member'
            data={editingMember}
            context={{
              departmentId: activeDept?.id,
              teamId: activeTeam.id,
              projectId: activeProject?.id,
            }}
            onClose={() => setEditingMember(null)}
            onSave={handleSaveMember}
          />
        )}

        {knowledgeMember && (
          <MemberKnowledgePanel
            memberKey={`org:${knowledgeMember.id}`}
            memberName={knowledgeMember.name}
            visible={Boolean(knowledgeMember)}
            onClose={() => setKnowledgeMember(null)}
          />
        )}
      </div>
    );
  }

  const chatTitle =
    activeProject && activeProject.name !== headerMember.name
      ? `${activeProject.name} · ${headerMember.name}`
      : headerMember.name;
  const agentRole = headerMember.title || headerMember.role;
  const newChatLabel = activeProject
    ? t('team.organization.newProjectChat', { defaultValue: 'New Project Chat' })
    : activeTeam
      ? t('team.organization.newTeamChat', { defaultValue: 'New Team Chat' })
      : !isCeoChat && activeTargetAgent
        ? t('team.organization.newMessage', { defaultValue: 'New Message' })
        : t('team.organization.newCeoChat', { defaultValue: 'New CEO chat' });
  const folderLabel = activeWorkspacePath
    ? t('team.organization.openFolder', { defaultValue: 'Open working folder' })
    : t('team.organization.bindFolderClick');

  const memberActions = (
    <>
      <Tooltip content={t('common.refresh', { defaultValue: 'Refresh' })}>
        <Button
          type='text'
          size='mini'
          icon={<Refresh size={13} theme='outline' />}
          aria-label={t('common.refresh', { defaultValue: 'Refresh' })}
          onClick={() => void refreshOrganizationData()}
        />
      </Tooltip>
      <Tooltip
        content={
          expanded ? t('common.collapse', { defaultValue: 'Collapse' }) : t('common.expand', { defaultValue: 'Expand' })
        }
      >
        <Button
          type='text'
          size='mini'
          aria-pressed={expanded}
          icon={expanded ? <OffScreen size={15} /> : <FullScreen size={15} />}
          aria-label={
            expanded
              ? t('common.collapse', { defaultValue: 'Collapse' })
              : t('common.expand', { defaultValue: 'Expand' })
          }
          onClick={() => setExpanded((value) => !value)}
        />
      </Tooltip>
    </>
  );

  return (
    <div ref={directShellRef} className={teamChatStyles.directShell}>
      <div className={classNames(teamChatStyles.slot, 'flex-1 select-text')}>
        {!isDocked && (
          <UnifiedTeamHeader
            paneTitle={headerTitle}
            moveTitleToAppBar={!effectiveSideBySide}
            appTitle={
              <>
                <span className='truncate text-sm font-semibold' title={chatTitle}>
                  {chatTitle}
                </span>
                <span className='truncate text-xs font-normal text-t-secondary' title={agentRole}>
                  {agentRole}
                </span>
              </>
            }
            title={
              <div className='flex items-center gap-6px min-w-0'>
                <Peoples size={17} className='shrink-0' aria-hidden='true' />
                <h2 className='m-0 text-15px truncate font-600' title={headerTitle}>
                  {headerTitle}
                </h2>
                {agentRole && agentRole !== headerTitle && (
                  <span className='truncate text-xs text-t-tertiary'>{agentRole}</span>
                )}
              </div>
            }
            controlsSlot={
              <HeaderTools
                pinned={
                  <>
                    <TeamViewToggle
                      showLabel
                      value={directMode}
                      parallelDisabled={!reports.length}
                      onChange={(mode) => changeDirectView(mode)}
                    />
                    {(activeProject || activeDept) && (
                      <Tooltip
                        content={t('team.configModal.openButtonTooltip', {
                          defaultValue: 'Configure models & permissions for all teammates',
                        })}
                      >
                        <Button
                          size='small'
                          type='text'
                          icon={<SettingConfig size={14} theme='outline' />}
                          aria-label={t('team.configModal.openButtonTooltip', {
                            defaultValue: 'Configure models & permissions for all teammates',
                          })}
                          onClick={() => setParallelLaunchTarget(activeProject ? 'project' : 'department')}
                          data-testid='org-header-config-modal-btn'
                        />
                      </Tooltip>
                    )}
                  </>
                }
                primary={
                  <>
                    {activeConversation && (
                      <SessionCostBadge
                        compact
                        conversationId={activeConversation.id}
                        onClick={() => void navigate('/settings/costs')}
                      />
                    )}
                    <Button
                      type='text'
                      size='small'
                      icon={<Plus size={15} />}
                      title={newChatLabel}
                      aria-label={newChatLabel}
                      onClick={handleNewConversation}
                    />
                  </>
                }
              >
                {memberActions}
                {(activeProject || activeDept) && (
                  <Tooltip content={t('team.leader.options', { defaultValue: 'Switch leader or configure backup' })}>
                    <Button
                      size='small'
                      type='text'
                      icon={<Crown size={13} theme='outline' />}
                      aria-label={t('team.leader.options', { defaultValue: 'Leader' })}
                      onClick={() => setParallelLaunchTarget(activeProject ? 'project' : 'department')}
                    >
                      {t('team.leader.buttonLabel', { defaultValue: 'Leader' })}
                    </Button>
                  </Tooltip>
                )}
                {isCeoChat && (
                  <>
                    <SendBoxTokenEstimator {...ceoUsageProps} draftText='' position='bottom' />
                    <span
                      title={
                        [ceoLinkedDept?.name, ceoLinkedProject?.name].filter(Boolean).join(' / ') ||
                        t('team.organization.ceoNoWorkLink')
                      }
                    >
                      <Dropdown
                        trigger='click'
                        position='br'
                        droplist={
                          <Menu
                            onClickMenuItem={(key) => {
                              if (key === 'clear') {
                                updateCeoWorkLink(undefined, undefined);
                                return;
                              }
                              if (key === 'project:none') {
                                updateCeoWorkLink(ceoLinkedDept?.id, undefined);
                                return;
                              }
                              if (key.startsWith('project:')) {
                                const projectId = key.slice('project:'.length);
                                const project = projects.find((p) => p.id === projectId);
                                updateCeoWorkLink(project?.departmentId ?? ceoLinkedDept?.id, projectId);
                                return;
                              }
                              if (key.startsWith('dept:')) {
                                const deptId = key.slice('dept:'.length);
                                const keepProject = ceoLinkedProject?.departmentId === deptId;
                                updateCeoWorkLink(deptId, keepProject ? ceoLinkedProject?.id : undefined);
                              }
                            }}
                          >
                            <Menu.Item key='clear'>
                              {t('team.organization.ceoClearWorkLink', { defaultValue: 'Clear work link' })}
                            </Menu.Item>
                            <Menu.SubMenu
                              key='dept'
                              title={t('team.organization.ceoChooseDepartment', { defaultValue: 'Department' })}
                            >
                              {hierarchy.departments.map((dept) => (
                                <Menu.Item key={`dept:${dept.id}`}>{dept.name}</Menu.Item>
                              ))}
                            </Menu.SubMenu>
                            <Menu.SubMenu
                              key='project'
                              title={t('team.organization.ceoChooseProject', { defaultValue: 'Project' })}
                            >
                              {projects
                                .filter((project) => !ceoLinkedDept?.id || project.departmentId === ceoLinkedDept.id)
                                .map((project) => (
                                  <Menu.Item key={`project:${project.id}`}>{project.name}</Menu.Item>
                                ))}
                              {ceoLinkedDept && (
                                <Menu.Item key='project:none'>
                                  {t('team.organization.ceoNoProject', { defaultValue: 'No specific project' })}
                                </Menu.Item>
                              )}
                            </Menu.SubMenu>
                          </Menu>
                        }
                      >
                        <Tooltip content={t('team.organization.ceoEditWorkLink', { defaultValue: 'Edit work link' })}>
                          <Button
                            type='text'
                            size='mini'
                            icon={<Edit size={13} theme='outline' />}
                            aria-label={t('team.organization.ceoEditWorkLink', { defaultValue: 'Edit work link' })}
                            className='!px-4px !h-24px text-t-secondary hover:text-primary'
                          />
                        </Tooltip>
                      </Dropdown>
                    </span>
                  </>
                )}
                <Button
                  type='text'
                  size='small'
                  icon={<FolderClose size={14} />}
                  aria-label={folderLabel}
                  title={folderLabel}
                  onClick={() => void handleOpenWorkspaceFolder()}
                />
                {activeWorkspacePath && activeWorkspacePath === hierarchy.rootCeo.workspacePath && (
                  <Button
                    type='text'
                    size='mini'
                    icon={<Close size={12} />}
                    aria-label={t('team.organization.unbindFolder')}
                    title={t('team.organization.unbindFolder')}
                    onClick={handleClearWorkspaceFolder}
                  />
                )}
                {!isCeoChat && !activeProject && !activeTeam && activeDept && (
                  <Button
                    type='text'
                    size='mini'
                    icon={<Edit size={13} />}
                    aria-label={t('team.organization.setFolder')}
                    title={t('team.organization.setFolder')}
                    onClick={() => setEditingDepartment(activeDept)}
                  />
                )}
                <ChatHistoryButton
                  items={activeEntityHistoryItems}
                  activeId={activeConversation?.id}
                  onSelect={handleSelectHistoryConversation}
                  onNewChat={handleNewConversation}
                  tooltip={t('team.organization.chatHistory', { defaultValue: 'History' })}
                  title={t('team.history.entityTitle', {
                    defaultValue: '{{name}} history',
                    name: headerTitle,
                  })}
                  testId='org-chat-history-btn'
                  buttonType='secondary'
                />
                {!isCeoChat && (
                  <>
                    <Tooltip content={t('team.knowledgeRepos.chipLabel', { defaultValue: 'Knowledge & Documents' })}>
                      <Button
                        type='text'
                        size='small'
                        icon={<BookOne size={13} theme='outline' />}
                        onClick={() => setKnowledgeMember(currentTargetAgent)}
                        aria-label={t('team.knowledgeRepos.chipLabel')}
                      />
                    </Tooltip>
                    <Tooltip
                      content={t('team.organization.editTeammate', { defaultValue: 'Edit teammate & knowledge' })}
                    >
                      <Button
                        type='text'
                        size='small'
                        icon={<Edit size={13} theme='outline' />}
                        onClick={() => setEditingMember(currentTargetAgent)}
                        aria-label={t('team.organization.editTeammate')}
                      />
                    </Tooltip>
                  </>
                )}
                <Button
                  size='small'
                  type={orgViewMode === 'split' ? 'primary' : 'text'}
                  icon={<NetworkTree size={14} theme='outline' />}
                  aria-pressed={orgViewMode === 'split'}
                  title={
                    orgViewMode === 'split'
                      ? t('team.organization.closeSideBySideCanvas', { defaultValue: 'Close 2D Canvas' })
                      : t('team.organization.openSideBySideCanvas', { defaultValue: 'Open 2D Canvas side by side' })
                  }
                  aria-label={
                    orgViewMode === 'split'
                      ? t('team.organization.closeSideBySideCanvas', { defaultValue: 'Close 2D Canvas' })
                      : t('team.organization.openSideBySideCanvas', { defaultValue: 'Open 2D Canvas side by side' })
                  }
                  onClick={() => setOrgViewMode(orgViewMode === 'split' ? 'chat' : 'split')}
                />
                <Tooltip content={t('common.toggleWorkspace', { defaultValue: 'Toggle workspace' })}>
                  <Button
                    size='small'
                    type='text'
                    icon={<Browser size={14} theme='outline' />}
                    aria-label={t('common.toggleWorkspace', { defaultValue: 'Toggle workspace' })}
                    onClick={togglePaneWorkspace}
                    aria-pressed={!rightSiderCollapsed}
                  />
                </Tooltip>
              </HeaderTools>
            }
            tabsSlot={
              <div className={teamChatStyles.memberStrip}>
                <div ref={memberTabsRef} className={teamChatStyles.memberPills}>
                  <Button
                    type='text'
                    aria-pressed={focusedId === currentTargetAgent.id}
                    onClick={() => focusColumn(currentTargetAgent.id)}
                    className={teamChatStyles.memberPill}
                    title={currentTargetAgent.name}
                    data-testid='unified-leader-tab'
                  >
                    <span className={teamChatStyles.pillAvatar}>
                      <AgentLogoIcon backend={pinnedBackend || currentTargetAgent.assistant_backend} />
                      <span
                        className={classNames(teamChatStyles.pillStatus, {
                          'bg-success': runStatus === 'idle' || runStatus === 'running',
                          'animate-pulse': runStatus === 'running',
                          'bg-danger': runStatus === 'error',
                        })}
                        aria-label={`${t('team.organization.status', { defaultValue: 'Status' })}: ${runStatusLabel}`}
                      />
                    </span>
                    <span className='truncate'>{currentTargetAgent.name}</span>
                    <Crown size={14} theme='filled' className='text-warning shrink-0' />
                  </Button>
                  {reports.map((entry, index) => {
                    if (
                      unifiedSearchQuery.trim() &&
                      !entry.agent.name.toLowerCase().includes(unifiedSearchQuery.trim().toLowerCase())
                    )
                      return null;
                    return (
                      <Button
                        key={entry.nodeId}
                        title={entry.agent.name}
                        aria-pressed={focusedId === entry.agent.id}
                        style={
                          {
                            '--member-accent': TEAM_MEMBER_PALETTE[1 + (index % (TEAM_MEMBER_PALETTE.length - 1))],
                          } as React.CSSProperties
                        }
                        type='text'
                        onClick={() => focusColumn(entry.agent.id)}
                        className={classNames(
                          teamChatStyles.memberPill,
                          directReportOpenNodeIds.includes(entry.nodeId) && teamChatStyles.openPill
                        )}
                      >
                        <span className={teamChatStyles.pillAvatar}>
                          <Robot size={14} aria-hidden='true' />
                          <span
                            className={classNames(
                              teamChatStyles.pillStatus,
                              entry.status === 'working' ? 'bg-success animate-pulse' : 'bg-fill-4'
                            )}
                          />
                        </span>
                        <span className='truncate'>{entry.agent.name}</span>
                      </Button>
                    );
                  })}
                </div>
                <div className='flex items-center gap-4px shrink-0'>
                  <Popover
                    trigger='click'
                    position='br'
                    popupVisible={unifiedSearchOpen}
                    onVisibleChange={(open) => {
                      setUnifiedSearchOpen(open);
                      if (!open) setUnifiedSearchQuery('');
                    }}
                    content={
                      <div className='flex flex-col gap-4px w-220px'>
                        <Input
                          size='small'
                          value={unifiedSearchQuery}
                          onChange={setUnifiedSearchQuery}
                          placeholder={t('team.filterMembers')}
                          allowClear
                        />
                        <div className='max-h-240px overflow-y-auto'>
                          {directReportRoster?.entries
                            .filter((entry) =>
                              entry.agent.name.toLowerCase().includes(unifiedSearchQuery.trim().toLowerCase())
                            )
                            .map((entry) => (
                              <div key={entry.nodeId} className='flex items-center'>
                                {' '}
                                <Button
                                  type='text'
                                  className='flex-1 min-w-0 !justify-start'
                                  onClick={() => {
                                    setUnifiedSearchOpen(false);
                                    setUnifiedSearchQuery('');
                                    focusColumn(entry.agent.id);
                                  }}
                                >
                                  <span className='truncate'>{entry.agent.name}</span>
                                </Button>
                                {!activeProject && (
                                  <Button
                                    size='mini'
                                    type='text'
                                    aria-label={t('conversation.splitView.openSideBySide', {
                                      defaultValue: 'Open side by side',
                                    })}
                                    title={t('conversation.splitView.openSideBySide', {
                                      defaultValue: 'Open side by side',
                                    })}
                                    icon={<OffScreen size={14} />}
                                    onClick={() => {
                                      setUnifiedSearchOpen(false);
                                      setUnifiedSearchQuery('');
                                      openDirectReportPane(entry.target);
                                    }}
                                  />
                                )}
                              </div>
                            ))}
                        </div>
                      </div>
                    }
                  >
                    <Button
                      type='text'
                      size='small'
                      icon={<Search size={15} />}
                      aria-label={t('team.filterMembers')}
                      title={t('team.filterMembers')}
                    />
                  </Popover>
                  {(activeProject || activeDept) && (
                    <Button
                      className={teamChatStyles.addMember}
                      type='text'
                      icon={<Plus size={15} />}
                      aria-label={t('team.addMember.title')}
                      title={t('team.addMember.title')}
                      onClick={() => setParallelLaunchTarget(activeProject ? 'project' : 'department')}
                    >
                      <span className={teamChatStyles.addMemberText}>{t('team.addMember.title')}</span>
                    </Button>
                  )}
                </div>
              </div>
            }
          />
        )}

        {directMode === 'board' && (
          <OrgMemberBoard
            members={[currentTargetAgent, ...reports.map((entry) => entry.agent)]}
            projectId={activeProject?.id}
            departmentId={activeDept?.id}
            conversationFor={(member) =>
              member.id === currentTargetAgent.id ? activeConversation : getMemberConversation(member)
            }
            working={(member) =>
              member.id === currentTargetAgent.id ? showWorking : Boolean(executingMemberIds[member.id])
            }
            onSelect={(id) => changeDirectView('single', id)}
          />
        )}
        <div
          data-testid='org-direct-columns'
          data-view={directMode}
          data-chat-composer-layout={directMode}
          hidden={directMode === 'board'}
          className={directMode === 'board' ? 'hidden' : 'flex flex-1 min-h-0 overflow-x-auto overflow-y-hidden'}
        >
          <div
            ref={(el) => {
              directColumns.current[currentTargetAgent.id] = el;
            }}
            data-slot-id={currentTargetAgent.id}
            hidden={directMode === 'single' && focusedId !== currentTargetAgent.id}
            onFocusCapture={() => selectColumn(currentTargetAgent.id)}
            onPointerDown={() => selectColumn(currentTargetAgent.id)}
            className={classNames(
              'flex-1 min-h-0 flex-col',
              directMode === 'single' && focusedId !== currentTargetAgent.id ? 'hidden' : 'flex',
              directMode === 'parallel' ? 'min-w-320px' : 'min-w-0'
            )}
          >
            {/* Inline open-chat error (set when the sidebar cannot resolve a target) */}

            {/* Message timeline */}
            <div
              ref={scrollRef}
              className={projectWelcome ? 'hidden' : 'flex-1 overflow-y-auto p-24px flex flex-col gap-18px min-h-0'}
              onScroll={(event) => {
                const chat = event.currentTarget;
                followChatScroll.current = chat.scrollHeight - chat.scrollTop - chat.clientHeight <= 24;
              }}
            >
              {projectWelcome ? null : messages.length === 0 && !showWorking ? (
                <div className='my-auto flex flex-col items-center justify-center max-w-560px mx-auto text-center gap-16px select-none py-32px'>
                  <span className='size-64px rounded-20px bg-primary-light-1 flex items-center justify-center text-xl shadow-md border border-warning/30'>
                    {activeProject ? (
                      <FolderClose size={32} theme='outline' className='text-warning' />
                    ) : activeTeam ? (
                      <Peoples size={32} theme='outline' className='text-primary' />
                    ) : activeTargetAgent ? (
                      <Robot size={32} theme='outline' className='text-primary' />
                    ) : (
                      <Crown size={32} theme='outline' className='text-warning' />
                    )}
                  </span>
                  <div className='flex flex-col gap-6px'>
                    <h2 className='text-lg font-bold text-t-primary m-0'>
                      {activeProject
                        ? t('team.organization.projectWorkspace', {
                            defaultValue: 'Project Workspace: {{name}}',
                            name: activeProject.name,
                          })
                        : activeTeam
                          ? t('team.organization.teamWorkspace', {
                              defaultValue: 'Team Workspace: {{name}}',
                              name: activeTeam.name,
                            })
                          : activeTargetAgent
                            ? t('team.organization.directLine', {
                                defaultValue: 'Direct Line: {{name}}',
                                name: activeTargetAgent.name,
                              })
                            : t('team.organization.globalExecutiveCommand', {
                                defaultValue: 'Global Executive Command',
                              })}
                    </h2>
                  </div>

                  <div className='flex flex-col gap-8px w-full mt-8px'>
                    <span className='text-xs font-mono text-t-tertiary uppercase tracking-wider'>
                      {t('team.organization.suggestedTopics', { defaultValue: 'Suggested Topics' })}
                    </span>
                    <div className='flex flex-col gap-6px'>
                      {(activeProject
                        ? [
                            t('team.organization.suggestReviewProject', {
                              defaultValue: 'Review the project files and architecture',
                            }),
                            t('team.organization.suggestProjectDeliverables', {
                              defaultValue: 'What are the key deliverables and status for this project?',
                            }),
                            t('team.organization.suggestImplementFeature', {
                              defaultValue: 'Help me implement the next feature for this project',
                            }),
                          ]
                        : activeTeam
                          ? [
                              t('team.organization.suggestTeamPriorities', {
                                defaultValue: 'What are your active priorities and task status?',
                              }),
                              t('team.organization.suggestTeamDeliverables', {
                                defaultValue: 'Review our team deliverables and suggest improvements',
                              }),
                              t('team.organization.suggestSprintBreakdown', {
                                defaultValue: 'Prepare a sprint breakdown for our assigned tasks',
                              }),
                            ]
                          : activeTargetAgent
                            ? [
                                ...(activeDept && activeTargetAgent.role === 'department_head'
                                  ? [
                                      t('team.organization.suggestDiscoverDeptProjects', {
                                        defaultValue:
                                          'Search for all projects under this department folder and add them automatically',
                                      }),
                                    ]
                                  : []),
                                t('team.organization.suggestAgentPriorities', {
                                  defaultValue: 'What are your active priorities and task status?',
                                }),
                                t('team.organization.suggestAgentDeliverables', {
                                  defaultValue: 'Review our workspace deliverables and suggest improvements',
                                }),
                                t('team.organization.suggestAgentSprint', {
                                  defaultValue: 'Prepare a sprint breakdown for our assigned tasks',
                                }),
                              ]
                            : [
                                t('team.organization.suggestCreateDeptEngineering', {
                                  defaultValue: 'Create department Engineering',
                                }),
                                t('team.organization.suggestCreateDeptMarketing', {
                                  defaultValue: 'Create department Growth Marketing',
                                }),
                                t('team.organization.suggestCreateTeamMobile', {
                                  defaultValue: 'Create team Mobile in department Engineering',
                                }),
                                t('team.organization.suggestHireSpecialist', {
                                  defaultValue: 'Hire specialist Performance Engineer to team Mobile with model gpt-4o',
                                }),
                                t('team.organization.suggestCreateProject', {
                                  defaultValue: 'Create project iOS Redesign under department Engineering',
                                }),
                              ]
                      ).map((suggestion) => (
                        <Button
                          key={suggestion}
                          type='text'
                          onClick={() => handleQuickPrompt(suggestion)}
                          className='w-full px-14px py-8px rounded-10px bg-fill-2 hover:bg-fill-3 border border-[var(--color-border-2)] text-left text-xs text-t-primary hover:border-primary/40 transition-all cursor-pointer flex items-center justify-between group'
                        >
                          <span>{suggestion}</span>
                        </Button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  {messages.map((msg, idx) => {
                    if (msg.cliSwitch) {
                      return (
                        <div
                          key={msg.id}
                          role='separator'
                          className='my-12px flex items-center gap-8px text-xs text-t-secondary'
                        >
                          <span className='flex-1 border-t border-[var(--color-border-2)]' />
                          <span>{t('team.organization.cliSwitched', msg.cliSwitch)}</span>
                          <span className='flex-1 border-t border-[var(--color-border-2)]' />
                        </div>
                      );
                    }
                    const isUser = msg.role === 'user';
                    const displayContent = isUser ? stripTaskBreakdownPrompt(msg.content) : msg.content;
                    const showPersistedRecovery =
                      isHaltedMessage(msg) &&
                      idx === lastChatMessageIndex &&
                      !isExecuting &&
                      errorState?.threadId !== activeConversation?.id &&
                      Boolean(findLastSubstantiveUserMessage(messages));
                    const isFailure =
                      !isUser &&
                      (isChatFailure(displayContent, msg.role === 'system', isHaltedMessage(msg)) ||
                        msg.role === 'system_error');
                    if (isFailure) {
                      const latest = idx === lastChatMessageIndex && !isExecuting;
                      if (latest && errorState?.threadId === activeConversation?.id) return null;
                      return (
                        <div key={msg.id} className='w-full max-w-screen-md'>
                          <ErrorCard
                            payload={displayContent}
                            onCopy={() => void copyToClipboard(displayContent, msg.id)}
                            onRetry={showPersistedRecovery ? () => void retryExecution() : undefined}
                            onResume={showPersistedRecovery ? () => void resumeExecution() : undefined}
                            onOpenSettings={() => void navigate('/settings/model')}
                            modelAction={
                              latest && supportsCliSwitch && isQuotaError(displayContent) ? (
                                renderCliSelector(t('team.organization.switchCli'), switchCliAndRetry)
                              ) : latest ? (
                                <OrgModelSelector
                                  label={t('common.chatError.switchModel')}
                                  currentModel={composerModel}
                                  runtimeModels={cliModelOptions}
                                  thoughtLevel={cliThoughtLevel}
                                  onSelectThoughtLevel={selectThoughtLevel}
                                  allowedProviderModels={pinnedProviderModels}
                                  onSelectModel={selectComposerModel}
                                  disabled={changingModelIds.includes(currentTargetAgent.id)}
                                />
                              ) : undefined
                            }
                          />
                        </div>
                      );
                    }
                    return (
                      <div
                        key={msg.id}
                        className={classNames(
                          'flex w-full',
                          isUser ? 'max-w-800px ml-auto flex-row-reverse' : 'max-w-[75%] mr-auto'
                        )}
                      >
                        {/* Bubble */}
                        <div
                          className={classNames(
                            'flex flex-col gap-4px min-w-0',
                            isUser ? 'max-w-[85%] items-end' : 'w-full items-start'
                          )}
                        >
                          <div className='flex items-center gap-6px text-xs text-t-tertiary select-none px-2px'>
                            <span className='font-semibold text-t-secondary'>{msg.sender}</span>
                            <span>•</span>
                            <span>
                              {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </span>
                            <Button
                              type='text'
                              size='mini'
                              icon={<Copy size={11} theme='outline' />}
                              onClick={() => void copyToClipboard(displayContent, msg.id)}
                              aria-label='Copy message'
                              className='!px-2px !h-16px text-t-tertiary hover:text-primary ml-auto'
                            />
                            {copiedId === msg.id && <span className='text-xs text-primary ml-2px'>Copied</span>}
                          </div>

                          <div
                            className={
                              !isUser && msg.role !== 'system'
                                ? 'w-full min-w-0 select-text break-words text-t-primary'
                                : classNames(
                                    'p-14px rounded-14px text-sm leading-relaxed border shadow-sm select-text whitespace-pre-wrap break-words',
                                    msg.role !== 'system' && teamChatStyles.messageBubble,
                                    isUser
                                      ? 'bg-message-user border-[var(--color-border-2)] text-t-primary rounded-tr-2px'
                                      : 'bg-warning-light-1 border-warning/30 text-t-primary rounded-tl-2px'
                                  )
                            }
                          >
                            {isUser ? (
                              <>
                                {displayContent}
                                <OrgChatAttachments files={msg.files} workspacePath={activeWorkspacePath} />
                              </>
                            ) : (
                              <>
                                <OrgMessageContent
                                  workspacePath={activeWorkspacePath}
                                  content={displayContent}
                                  toolMessages={msg.toolMessages}
                                  durationMs={msg.durationMs}
                                />
                                {msg.tokenUsage && (
                                  <div className='mt-6px'>
                                    <MessageTokenUsage tokenUsage={msg.tokenUsage} />
                                  </div>
                                )}
                              </>
                            )}
                            {msg.createdEntities && msg.createdEntities.length > 0 && (
                              <div className='mt-10px flex flex-wrap gap-6px'>
                                {msg.createdEntities.map((ref) => (
                                  <Button
                                    key={`${ref.type}-${ref.id}`}
                                    type='text'
                                    onClick={() => handleSelectCreatedEntity(ref)}
                                    className='inline-flex items-center gap-6px px-8px py-3px rounded-6px bg-primary-light-1 hover:bg-primary-light-2 border border-primary-light-3 text-left text-xs text-t-primary font-medium transition-colors cursor-pointer'
                                    aria-label={ref.name}
                                  >
                                    <span className='text-xs font-mono uppercase opacity-75'>[{ref.type}]</span>
                                    <span className='truncate max-w-220px'>{ref.name}</span>
                                  </Button>
                                ))}
                              </div>
                            )}
                            {showPersistedRecovery && (
                              <div className='mt-10px flex items-center gap-8px flex-wrap'>
                                <Button
                                  size='small'
                                  type='secondary'
                                  icon={<PlayOne size={12} theme='outline' />}
                                  onClick={() => void resumeExecution()}
                                  className='!text-xs'
                                >
                                  {t('team.organization.resume', { defaultValue: 'Resume' })}
                                </Button>
                                <Button
                                  size='small'
                                  type='secondary'
                                  icon={<Refresh size={12} theme='outline' />}
                                  onClick={() => void retryExecution()}
                                  className='!text-xs'
                                >
                                  {t('team.organization.retry', { defaultValue: 'Retry' })}
                                </Button>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  {/* Active structure proposal card */}
                  {activeProposal && (
                    <div className='flex max-w-800px w-full mr-auto'>
                      <div className='flex flex-col gap-4px min-w-0 max-w-[90%]'>
                        <div className='text-xs text-t-tertiary px-2px'>Root CEO • Proposed Organization Structure</div>
                        <OrgProposalCard
                          cardData={activeProposal}
                          onApprove={(createdRefs, lineupId) => {
                            setActiveProposal(null);
                            if (activeConversation && (createdRefs.length > 0 || lineupId)) {
                              const approvalText = lineupId
                                ? `User approved the proposal. approved_lineup_id=${lineupId}. Use this id in assign_task.`
                                : 'User approved the proposal.';
                              const entityMsg: OrgConversationMessage = {
                                id: `msg-${Date.now()}-created`,
                                sender: 'System',
                                role: 'system',
                                content: `${t('team.organization.createdEntities', { defaultValue: 'Created:' })}\nApproved and instantiated ${createdRefs.length} organizational entities.\n${approvalText}`,
                                timestamp: Date.now(),
                                createdEntities: createdRefs,
                              };
                              addOrgConversation({
                                ...activeConversation,
                                messages: [...activeConversation.messages, entityMsg],
                              });
                            }
                          }}
                          onReject={() => {
                            setActiveProposal(null);
                            if (activeConversation) {
                              const rejectMsg: OrgConversationMessage = {
                                id: `msg-${Date.now()}-reject`,
                                sender: 'System',
                                role: 'system',
                                content: 'Organization structure proposal rejected by user.',
                                timestamp: Date.now(),
                              };
                              addOrgConversation({
                                ...activeConversation,
                                messages: [...activeConversation.messages, rejectMsg],
                              });
                            }
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {/* Active lineup confirmation card */}
                  {activeAskLineup && (
                    <div className='flex max-w-800px w-full mr-auto'>
                      <div className='flex flex-col gap-6px p-12px rounded-lg bg-[var(--color-bg-2)] border border-[var(--color-border-2)] text-sm max-w-[90%] shadow-sm'>
                        <div className='text-xs font-mono text-t-tertiary px-2px'>
                          Root CEO • Team Lineup Confirmation
                        </div>
                        <div className='font-medium text-t-primary'>{activeAskLineup.question}</div>
                        <div className='flex flex-wrap gap-8px my-4px'>
                          {Array.isArray(activeAskLineup.suggestedMembers || activeAskLineup.members) &&
                            (
                              (activeAskLineup.suggestedMembers || activeAskLineup.members) as Array<{
                                name?: string;
                                role?: string;
                                assistant?: string;
                              }>
                            ).map((m, idx) => (
                              <div
                                key={idx}
                                className='px-8px py-4px rounded bg-[var(--color-fill-2)] text-xs border border-[var(--color-border-2)] flex items-center gap-4px'
                              >
                                <span className='font-medium'>{m.name || 'Agent'}</span>
                                {(m.role || m.assistant) && (
                                  <span className='text-t-tertiary text-xs'>({m.role || m.assistant})</span>
                                )}
                              </div>
                            ))}
                        </div>
                        <div className='flex gap-8px mt-4px'>
                          <Button
                            type='primary'
                            size='small'
                            onClick={() => {
                              const res = handleUserAnswerAsk(activeAskLineup, 'yes');
                              setActiveAskLineup(null);
                              lastAskUserPayloadRef.current = null;
                              void executeTurn(res.answer);
                            }}
                          >
                            {t('common.approve', { defaultValue: 'Approve' })}
                          </Button>
                          <Button
                            size='small'
                            onClick={() => {
                              setActiveAskLineup(null);
                              lastAskUserPayloadRef.current = null;
                              void executeTurn('No, do not recruit this lineup.');
                            }}
                          >
                            {t('common.reject', { defaultValue: 'Reject' })}
                          </Button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Active permission request card */}
                  {activePermission && (
                    <div className='flex max-w-800px w-full mr-auto'>
                      <div className='flex flex-col gap-4px min-w-0 max-w-[90%]'>
                        <div className='text-xs font-mono text-t-tertiary px-2px flex items-center gap-6px'>
                          <span>
                            {activePermission.agentName ? `${activePermission.agentName} • ` : 'Agent • '}
                            {activePermission.toolName ? `${activePermission.toolName} • ` : ''}
                            Permission Request
                          </span>
                          {permissionQueue.length > 1 && (
                            <span className='px-6px py-1px rounded-full bg-warning-light-2 text-warning text-xs font-medium'>
                              1 of {permissionQueue.length}
                            </span>
                          )}
                        </div>
                        <div className='p-14px rounded-8px border border-warning/30 bg-bg-2 shadow-sm flex flex-col gap-10px'>
                          <div className='text-sm font-semibold text-t-primary'>{activePermission.description}</div>
                          <div className='text-xs text-t-secondary'>
                            This agent action requires confirmation before proceeding.
                          </div>
                          <div className='flex items-center gap-8px flex-wrap pt-4px'>
                            {activePermission.options && activePermission.options.length > 0 ? (
                              activePermission.options.map((opt) => (
                                <Button
                                  key={opt.option_id || opt.value || opt.name}
                                  type={
                                    opt.kind?.includes('allow') || opt.option_id?.includes('allow')
                                      ? 'primary'
                                      : 'default'
                                  }
                                  status={
                                    opt.kind?.includes('deny') ||
                                    opt.kind?.includes('reject') ||
                                    opt.option_id?.includes('deny') ||
                                    opt.option_id?.includes('reject')
                                      ? 'danger'
                                      : 'default'
                                  }
                                  size='small'
                                  onClick={() => void handleResolvePermission(opt.option_id || opt.value)}
                                >
                                  {opt.name || opt.label || opt.option_id || opt.value || 'Allow'}
                                </Button>
                              ))
                            ) : (
                              <>
                                <Button
                                  type='primary'
                                  size='small'
                                  onClick={() => void handleResolvePermission('proceed_once')}
                                >
                                  {t('codex.permissions.allow_once', { defaultValue: 'Allow Once' })}
                                </Button>
                                <Button size='small' onClick={() => void handleResolvePermission('proceed_always')}>
                                  {t('codex.permissions.allow_always', { defaultValue: 'Allow Always' })}
                                </Button>
                                <Button
                                  size='small'
                                  status='danger'
                                  onClick={() => void handleResolvePermission('deny')}
                                >
                                  {t('common.deny', { defaultValue: 'Deny' })}
                                </Button>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Live execution indicator */}
                  {showWorking && (
                    <div className='flex w-full mr-auto'>
                      <div className='flex flex-col gap-4px min-w-0 flex-1'>
                        <span className='text-xs font-semibold text-t-secondary px-2px'>{currentTargetAgent.name}</span>
                        <OrgMessageContent
                          workspacePath={activeWorkspacePath}
                          content={streamingContent}
                          toolMessages={liveToolMessages}
                          activityText={liveActivityText}
                          streaming
                          activityHeader={
                            <div className={teamChatStyles.liveHeader}>
                              <span
                                role='status'
                                className='inline-flex min-w-0 items-center gap-6px text-xs font-medium text-t-secondary'
                              >
                                <span className='size-7px rounded-full bg-primary animate-pulse shrink-0' />
                                <span className='truncate' title={liveStepText}>
                                  {liveStepText}
                                </span>
                              </span>
                              <div className='flex items-center gap-4px shrink-0'>
                                {streamingContent && (
                                  <Button
                                    size='mini'
                                    type='text'
                                    icon={<Copy size={11} theme='outline' />}
                                    onClick={() => void copyToClipboard(streamingContent, 'streaming')}
                                    aria-label={t('messages.copy', { defaultValue: 'Copy' })}
                                    className='!px-4px !h-20px text-t-tertiary hover:text-primary opacity-0 group-hover:opacity-100 transition-opacity'
                                  />
                                )}
                                {isExecuting && (
                                  <Button
                                    size='mini'
                                    type='secondary'
                                    icon={<Close size={12} theme='outline' />}
                                    onClick={stopExecution}
                                    className='!text-xs !h-22px !px-8px text-t-secondary hover:text-t-primary'
                                  >
                                    {t('team.organization.stop', { defaultValue: 'Stop' })}
                                  </Button>
                                )}
                              </div>
                            </div>
                          }
                        />
                      </div>
                    </div>
                  )}

                  {errorState && errorState.threadId === activeConversation?.id && !isExecuting && (
                    <div className='w-full max-w-screen-md'>
                      <ErrorCard
                        payload={errorState.message}
                        onCopy={() => void copyToClipboard(errorState.message, 'error-details')}
                        onRetry={() => void retryExecution()}
                        onResume={() => void resumeExecution()}
                        onOpenSettings={() => void navigate('/settings/model')}
                        modelAction={
                          supportsCliSwitch && isQuotaError(errorState.message) ? (
                            renderCliSelector(t('team.organization.switchCli'), switchCliAndRetry)
                          ) : (
                            <OrgModelSelector
                              label={t('common.chatError.switchModel')}
                              currentModel={composerModel}
                              runtimeModels={cliModelOptions}
                              thoughtLevel={cliThoughtLevel}
                              onSelectThoughtLevel={selectThoughtLevel}
                              allowedProviderModels={pinnedProviderModels}
                              onSelectModel={selectComposerModel}
                              disabled={changingModelIds.includes(currentTargetAgent.id)}
                            />
                          )
                        }
                      />
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Send Box */}
            <div className={projectWelcome ? teamChatStyles.projectWelcome : teamChatStyles.composer}>
              <div
                className={classNames(
                  'w-full mx-auto flex flex-col gap-8px',
                  projectWelcome ? 'max-w-1120px' : 'max-w-1280px'
                )}
              >
                {projectWelcome && (
                  <>
                    <div className='text-2xl font-semibold text-t-primary text-center'>
                      {t('conversation.welcome.title')}
                    </div>
                    <AssistantSelectionArea
                      assistants={presetAssistants}
                      selectedAssistantId={selectedAssistantId ?? defaultAssistant?.id}
                      localeKey={resolveLocaleKey(i18n.language)}
                      onSelectAssistant={selectCli}
                    />
                  </>
                )}
                {/* Show a "Connect a model" prompt if no model is configured */}
                {!currentAgentModel && !selectedAssistantId && (
                  <div className='flex items-center gap-10px px-14px py-8px rounded-10px bg-warning-light-1 border border-warning/30 text-sm text-t-primary'>
                    <span className='flex-1'>
                      {t('team.organization.noModelConfigured', {
                        defaultValue: 'No AI model connected. Connect a model in Settings to start chatting.',
                      })}
                    </span>
                    <Button
                      size='small'
                      type='secondary'
                      onClick={() => void navigate('/settings/model')}
                      className='!text-xs shrink-0'
                    >
                      {t('team.organization.goToSettings', { defaultValue: 'Open Settings' })}
                    </Button>
                  </div>
                )}
                <ContextUsageIndicator
                  key={activeConversation?.id ?? 'org-draft'}
                  tokenUsage={activeTurn?.tokenUsage ?? activeConversation?.tokenUsage ?? null}
                  cumulativeUsage={activeConversation?.cumulativeTokenUsage ?? null}
                  turnsUsage={activeConversation?.turnsTokenUsage}
                  context_limit={activeTurn?.contextLimit ?? activeConversation?.contextLimit ?? 0}
                  modelName={composerModel?.modelName || composerModel?.modelId}
                  providerName={selectedAssistantId ? getCliLabel(selectedAssistantId) : currentTargetAgent.name}
                  tokensSaved={orgLedgerTokensSaved > 0 ? orgLedgerTokensSaved : undefined}
                  onCompact={
                    activeConversation && activeConversation.messages.length >= 2
                      ? () => void handleSendMessage('/compact')
                      : undefined
                  }
                  compactDisabled={showWorking}
                />
                <div className={classNames(teamChatStyles.inputRow, 'chat-composer-shell')}>
                  <OrgChatAttachments
                    workspacePath={activeWorkspacePath}
                    files={attachments.files}
                    onRemove={attachments.remove}
                    isPasting={attachments.isPasting}
                  />
                  <div className={teamChatStyles.inputWell}>
                    {orgSlashController.isOpen && (
                      <div className='absolute bottom-full left-0 right-0 mb-8px z-50'>
                        <SlashCommandMenu
                          title={t('common.commandPalette.slashCommands.title', { defaultValue: 'Slash Commands' })}
                          hint={t('common.commandPalette.shortcuts.slashCommandsDescription', {
                            defaultValue: 'Type to filter commands',
                          })}
                          items={orgSlashMenuItems}
                          activeIndex={orgSlashController.activeIndex}
                          emptyText={t('common.noData', { defaultValue: 'No matching commands' })}
                          onHoverItem={orgSlashController.setActiveIndex}
                          onSelectItem={(item) => {
                            const idx = orgSlashMenuItems.findIndex((i) => i.key === item.key);
                            if (idx >= 0) orgSlashController.onSelectByIndex(idx);
                          }}
                        />
                      </div>
                    )}
                    <Input.TextArea
                      {...attachments.paste}
                      {...compositionHandlers}
                      rows={2}
                      value={inputPrompt}
                      onChange={handleInputChange}
                      onKeyDown={handleKeyDown}
                      placeholder={placeholderText}
                      className={teamChatStyles.composerInput}
                      autoFocus
                    />
                  </div>

                  <div
                    className={classNames(
                      teamChatStyles.composerModelRow,
                      isDocked && teamChatStyles.composerModelRowDocked
                    )}
                    data-composer-model-row
                  >
                    {isCeoChat && (
                      <Select
                        size='mini'
                        showSearch
                        filterOption={(inputValue, option) => {
                          const query = inputValue.trim().toLowerCase();
                          if (!query) return true;
                          const props = (
                            option as React.ReactElement<{
                              children?: React.ReactNode;
                              'data-search-text'?: string;
                            }>
                          )?.props;
                          const searchText = String(props?.['data-search-text'] ?? props?.children ?? '').toLowerCase();
                          return searchText.includes(query);
                        }}
                        value={effectiveCeoScopeValue}
                        onChange={(val) => setCeoBoundScope(parseCeoBoundScope(String(val)))}
                        triggerProps={{ autoAlignPopupWidth: false, position: 'tl' }}
                        className={teamChatStyles.ceoScopeSelect}
                        data-testid='ceo-scope-selector'
                        aria-label={t('team.organization.ceoScope', { defaultValue: 'Root CEO scope' })}
                      >
                        <Select.Option
                          value='global'
                          data-search-text={t('team.organization.ceoScopeGlobal', { defaultValue: 'Scope · Global' })}
                        >
                          {t('team.organization.ceoScopeGlobal', { defaultValue: 'Scope · Global' })}
                        </Select.Option>
                        {hierarchy.departments.map((dept) => {
                          const deptProjects = projects.filter((proj) => proj.departmentId === dept.id);
                          return (
                            <Select.OptGroup key={dept.id} label={dept.name}>
                              <Select.Option
                                value={`department:${dept.id}`}
                                data-search-text={`${dept.name} department`}
                              >
                                {dept.name}
                              </Select.Option>
                              {deptProjects.map((proj) => (
                                <Select.Option
                                  key={proj.id}
                                  value={`project:${proj.id}`}
                                  data-search-text={`${dept.name} ${proj.name} project`}
                                >
                                  {`↳ ${proj.name}`}
                                </Select.Option>
                              ))}
                            </Select.OptGroup>
                          );
                        })}
                        {(() => {
                          const deptIds = new Set(hierarchy.departments.map((d) => d.id));
                          const orphanProjects = projects.filter(
                            (proj) => !proj.departmentId || !deptIds.has(proj.departmentId)
                          );
                          if (orphanProjects.length === 0) return null;
                          return (
                            <Select.OptGroup
                              label={t('team.organization.otherProjects', { defaultValue: 'Other Projects' })}
                            >
                              {orphanProjects.map((proj) => (
                                <Select.Option
                                  key={proj.id}
                                  value={`project:${proj.id}`}
                                  data-search-text={`${proj.name} project`}
                                >
                                  {proj.name}
                                </Select.Option>
                              ))}
                            </Select.OptGroup>
                          );
                        })()}
                      </Select>
                    )}
                    {supportsCliSwitch && (!projectWelcome || !presetAssistants.length) && renderCliSelector()}
                    <OrgModelSelector
                      currentModel={composerModel}
                      runtimeModels={cliModelOptions}
                      thoughtLevel={cliThoughtLevel}
                      onSelectThoughtLevel={selectThoughtLevel}
                      allowedProviderModels={pinnedProviderModels}
                      onSelectModel={selectComposerModel}
                      disabled={showWorking || changingModelIds.includes(currentTargetAgent.id)}
                    />
                  </div>

                  <div className={teamChatStyles.composerToolbar}>
                    <div className='flex items-center gap-6px min-w-0 flex-1' data-composer-selectors>
                      <SendBoxTokenEstimator {...ceoUsageProps} draftText={inputPrompt} />
                      <Dropdown
                        trigger='click'
                        position='tl'
                        droplist={
                          <Menu
                            onClickMenuItem={(key) => {
                              setAutoApprovePermissions(key as AutoApprovePermissionsMode);
                            }}
                          >
                            <Menu.Item key='off'>Permission · Default</Menu.Item>
                            <Menu.Item key='read_only'>Permission · Read Only</Menu.Item>
                            <Menu.Item key='plan'>Permission · Plan</Menu.Item>
                            <Menu.Item key='yolo'>Permission · YOLO</Menu.Item>
                          </Menu>
                        }
                      >
                        <Tooltip
                          content={t('team.organization.autoApprovePermissionsTitle', {
                            defaultValue: 'Auto-approve agent tool permissions',
                          })}
                          position='top'
                        >
                          <Button
                            size='mini'
                            type='secondary'
                            className='!rounded-full !text-[11px] !h-24px !px-8px shrink-0'
                          >
                            {autoApprovePermissions === 'yolo'
                              ? 'YOLO'
                              : autoApprovePermissions === 'plan'
                                ? 'Plan'
                                : autoApprovePermissions === 'read_only'
                                  ? 'Read'
                                  : 'Default'}
                          </Button>
                        </Tooltip>
                      </Dropdown>
                    </div>

                    <div className={teamChatStyles.composerActionGroup}>
                      <Popover
                        trigger='click'
                        position='tl'
                        title={
                          <div className='font-semibold text-sm text-t-primary'>
                            {t('team.organization.autoApprovePermissionsTitle', {
                              defaultValue: 'Auto-approve agent tool permissions',
                            })}
                          </div>
                        }
                        content={
                          <div className='flex flex-col gap-12px max-w-320px p-4px'>
                            <div className='text-xs text-t-secondary leading-snug'>
                              {t('team.organization.autoApprovePermissionsHelp', {
                                defaultValue:
                                  'When on, agent tool requests (including shell commands) are allowed without asking. Folder and shell guards still apply.',
                              })}
                            </div>
                            <Radio.Group
                              direction='vertical'
                              value={autoApprovePermissions}
                              onChange={(val: string) => setAutoApprovePermissions(val as AutoApprovePermissionsMode)}
                              className='flex flex-col gap-8px'
                            >
                              <Radio value='plan'>
                                <div className='flex flex-col'>
                                  <span className='text-xs font-medium text-t-primary'>
                                    {t('team.organization.autoApproveModePlan', { defaultValue: 'Plan Mode' })}
                                  </span>
                                  <span className='text-xs text-t-tertiary'>
                                    {t('team.organization.autoApproveModePlanDesc', {
                                      defaultValue: 'Read-only planning — writes and shell commands are blocked',
                                    })}
                                  </span>
                                </div>
                              </Radio>
                              <Radio value='off'>
                                <div className='flex flex-col'>
                                  <span className='text-xs font-medium text-t-primary'>
                                    {t('team.organization.autoApproveModeOff', { defaultValue: 'Off' })}
                                  </span>
                                  <span className='text-xs text-t-tertiary'>
                                    {t('team.organization.autoApproveModeOffDesc', {
                                      defaultValue: 'Ask for confirmation on all agent tool requests',
                                    })}
                                  </span>
                                </div>
                              </Radio>
                              <Radio value='read_only'>
                                <div className='flex flex-col'>
                                  <span className='text-xs font-medium text-t-primary'>
                                    {t('team.organization.autoApproveModeReadOnly', {
                                      defaultValue: 'Read-only tools only',
                                    })}
                                  </span>
                                  <span className='text-xs text-t-tertiary'>
                                    {t('team.organization.autoApproveModeReadOnlyDesc', {
                                      defaultValue:
                                        'Auto-approve scan_folder, list_org, get_status, list_project_tasks',
                                    })}
                                  </span>
                                </div>
                              </Radio>
                              <Radio value='yolo'>
                                <div className='flex flex-col'>
                                  <span className='text-xs font-medium text-t-primary'>
                                    {t('team.organization.autoApproveModeYolo', { defaultValue: 'YOLO' })}
                                  </span>
                                  <span className='text-xs text-t-tertiary'>
                                    {t('team.organization.autoApproveModeYoloDesc', {
                                      defaultValue: 'Auto-approve all tool and shell requests',
                                    })}
                                  </span>
                                </div>
                              </Radio>
                            </Radio.Group>
                          </div>
                        }
                      >
                        <Button
                          size='small'
                          type='text'
                          icon={<Setting size={15} theme='outline' />}
                          aria-pressed={autoApprovePermissions !== 'off'}
                          className={classNames(
                            '!rounded-8px !size-28px !p-0',
                            autoApprovePermissions !== 'off' ? '!text-primary' : 'text-t-secondary hover:text-t-primary'
                          )}
                          title={t('team.organization.autoApprovePermissionsTitle', {
                            defaultValue: 'Auto-approve agent tool permissions',
                          })}
                          aria-label={t('team.organization.autoApprovePermissionsTitle', {
                            defaultValue: 'Auto-approve agent tool permissions',
                          })}
                        />
                      </Popover>

                      <Tooltip
                        content={`${
                          autoResumeOnError
                            ? t('team.organization.autoResumeOn', { defaultValue: 'Auto-resume: On' })
                            : t('team.organization.autoResumeOff', { defaultValue: 'Auto-resume: Off' })
                        } — ${t('team.organization.autoResumeTooltip', {
                          defaultValue: 'Automatically resume interrupted or errored tasks (up to 3 attempts)',
                        })}`}
                      >
                        <Button
                          size='small'
                          type='text'
                          icon={<PlayOne size={15} theme={autoResumeOnError ? 'filled' : 'outline'} />}
                          aria-pressed={autoResumeOnError}
                          aria-label={
                            autoResumeOnError
                              ? t('team.organization.autoResumeOn', { defaultValue: 'Auto-resume: On' })
                              : t('team.organization.autoResumeOff', { defaultValue: 'Auto-resume: Off' })
                          }
                          onClick={() => setAutoResumeOnError(!autoResumeOnError)}
                          className={classNames(
                            '!rounded-8px !size-28px !p-0 relative transition-all border border-solid',
                            autoResumeOnError
                              ? '!bg-primary/15 !text-primary !border-primary/40 hover:!bg-primary/25'
                              : '!bg-transparent !text-t-tertiary !border-transparent opacity-60 hover:opacity-100 hover:!text-t-primary hover:!bg-fill-2'
                          )}
                        >
                          {autoResumeOnError && (
                            <span
                              aria-hidden='true'
                              className='absolute top-3px right-3px size-5px rounded-full bg-primary'
                            />
                          )}
                        </Button>
                      </Tooltip>

                      {canResumeInterruptedTask && currentAgentModel && (
                        <Button
                          type='secondary'
                          size='small'
                          icon={<PlayOne size={13} theme='outline' />}
                          onClick={() => void resumeExecution()}
                          className='!rounded-10px !px-12px !h-30px !font-medium shrink-0'
                        >
                          {t('team.organization.resume', { defaultValue: 'Resume' })}
                        </Button>
                      )}
                      <HandyMicButton
                        conversationId={activeConversation?.backendConversationId ?? activeConversation?.id}
                        getDraft={() => inputPrompt}
                        onDraftChange={setInputPrompt}
                        onSend={(transcript) => handleSendMessage(transcript)}
                      />
                      <JarvisVoiceButton
                        active={!reports.some((r) => r.agent.id === focusedId)}
                        onActivateVoice={() => changeDirectView(directMode, currentTargetAgent.id)}
                        conversationId={activeConversation?.backendConversationId ?? activeConversation?.id}
                        latestAssistantMessage={(() => {
                          const msgs = activeConversation?.messages ?? [];
                          for (let i = msgs.length - 1; i >= 0; i--) {
                            if (msgs[i].role === 'assistant' && msgs[i].content?.trim()) {
                              return { id: msgs[i].id, content: msgs[i].content };
                            }
                          }
                          return null;
                        })()}
                        onSendPrompt={(prompt) => handleSendMessage(prompt)}
                      />
                      <Button
                        size='small'
                        type='text'
                        icon={<Copy size={15} theme='outline' />}
                        disabled={!inputPrompt.trim()}
                        onClick={() => void copyToClipboard(inputPrompt, 'input')}
                        aria-label='Copy input'
                        className='!rounded-8px !size-28px !p-0 text-t-secondary hover:text-t-primary disabled:opacity-45'
                      />
                      <Button
                        type='primary'
                        size='small'
                        icon={isExecuting ? <Close size={14} theme='outline' /> : <Send size={14} theme='outline' />}
                        loading={false}
                        disabled={
                          !isExecuting &&
                          (attachments.isPasting ||
                            (!inputPrompt.trim() && !attachments.files.length) ||
                            !currentAgentModel ||
                            changingModelIds.includes(currentTargetAgent.id))
                        }
                        onClick={() => void (isExecuting ? stopExecution() : handleSendMessage())}
                        className={classNames(teamChatStyles.composerCta, 'chat-send-action shrink-0 ms-4px')}
                      >
                        {isExecuting
                          ? t('team.organization.stop', { defaultValue: 'Stop' })
                          : t('team.organization.send', { defaultValue: 'Send' })}
                      </Button>
                    </div>
                  </div>
                </div>
                {projectWelcome && activeProject && (
                  <Button
                    type='text'
                    className='self-start max-w-full'
                    icon={<FolderClose />}
                    onClick={handleOpenWorkspaceFolder}
                  >
                    <span className='truncate' title={activeWorkspacePath ?? undefined}>
                      {t('guid.workspace.workInProject')} · {activeProject.name}
                    </span>
                  </Button>
                )}
              </div>
            </div>
          </div>
          {reports.map((entry) => {
            const member = entry.agent;
            if (directMode !== 'parallel' && !savedView?.mounted.includes(member.id)) return null;
            const conv = getMemberConversation(member);
            const department = hierarchy.departments.find((d) => d.id === conv.departmentId);
            return (
              <div
                key={viewKey + '-' + member.id}
                data-slot-id={member.id}
                hidden={directMode === 'single' && focusedId !== member.id}
                onFocusCapture={() => selectColumn(member.id)}
                onPointerDown={() => selectColumn(member.id)}
                ref={(el) => {
                  directColumns.current[member.id] = el;
                }}
                className={classNames(
                  'flex-1 min-h-0 flex-col',
                  directMode === 'single' && focusedId !== member.id ? 'hidden' : 'flex',
                  directMode === 'parallel'
                    ? 'min-w-320px border-s border-solid border-[var(--color-border-2)]'
                    : 'min-w-0'
                )}
              >
                <OrgTeamChatSlot
                  member={member}
                  workspacePath={
                    activeProject ? activeWorkspacePath : (department?.workspacePath ?? activeWorkspacePath)
                  }
                  departmentName={department?.name ?? activeDept?.name}
                  conversation={conv}
                  isLeader={entry.target.type === 'department_head'}
                  isHr={false}
                  isActive={focusedId === member.id}
                  onActivateVoice={() => selectColumn(member.id)}
                  isFullscreen={directMode === 'single'}
                  isExecuting={Boolean(executingMemberIds[member.id])}
                  isChangingModel={changingModelIds.includes(member.id)}
                  liveStepText={memberLiveSteps[member.id]}
                  liveToolMessages={memberLiveTools[member.id]}
                  streamingContent={memberStreaming[member.id]}
                  onToggleFullscreen={() =>
                    changeDirectView(directMode === 'single' ? 'parallel' : 'single', member.id)
                  }
                  onSendMessage={(text, files) => handleSendMemberMessage(member, text, files)}
                  currentAssistantId={resolveMemberCliAssistantId(member)}
                  onSelectCli={(assistantId) => handleSelectMemberCli(member, assistantId)}
                  onSelectModel={(model) => void handleSelectChatModel(member, conv, model)}
                  onSelectCreatedEntity={handleSelectCreatedEntity}
                  onEditTeammate={setEditingMember}
                  onOpenKnowledge={setKnowledgeMember}
                  historyItems={getMemberHistoryItems(member)}
                  activeHistoryId={conv.id}
                  onSelectHistory={handleSelectHistoryConversation}
                />
              </div>
            );
          })}
        </div>
        {isCeoChat && ceoProposal !== undefined && (
          <CeoTeamEditor proposal={ceoProposal} onClose={() => setCeoProposal(undefined)} />
        )}
        <OrgMasterFolderModal visible={isMasterModalOpen} onClose={() => setIsMasterModalOpen(false)} />

        {editingMember && (
          <OrgEntityEditModal
            visible={Boolean(editingMember)}
            entity='member'
            data={editingMember}
            context={{
              departmentId: activeDept?.id,
              teamId: activeTeam?.id,
            }}
            onClose={() => setEditingMember(null)}
            onSave={handleSaveMember}
          />
        )}

        {editingDepartment && (
          <OrgEntityEditModal
            visible={Boolean(editingDepartment)}
            entity='department'
            data={editingDepartment}
            context={{
              departmentId: editingDepartment.id,
            }}
            onClose={() => setEditingDepartment(null)}
          />
        )}

        {knowledgeMember && (
          <MemberKnowledgePanel
            memberKey={`org:${knowledgeMember.id}`}
            memberName={knowledgeMember.name}
            visible={Boolean(knowledgeMember)}
            onClose={() => setKnowledgeMember(null)}
          />
        )}

        {parallelLaunchTarget && (activeProject || activeDept) && (
          <OrgParallelTeamModal
            visible={Boolean(parallelLaunchTarget)}
            title={
              parallelLaunchTarget === 'project'
                ? activeProject?.name || t('team.organization.parallelTeamMode', { defaultValue: 'Parallel Team Mode' })
                : activeDept?.name || t('team.organization.parallelTeamMode', { defaultValue: 'Parallel Team Mode' })
            }
            roster={(() => {
              const items: ParallelTeamRosterMember[] = [];
              const seen = new Set<string>();
              const dept = activeDept;
              const deptTeams = dept ? flattenTeams(dept.teams) : [];

              if (parallelLaunchTarget === 'project' && activeProject) {
                const projectHead =
                  assignedProjectTeam(activeProject, dept)?.teamLeadAgent ||
                  (activeProject.memberIds?.[0]
                    ? (members ?? []).find((m) => m.id === activeProject.memberIds?.[0])
                    : undefined) ||
                  dept?.departmentCeoAgent;
                const leaderId = projectHead?.id || `leader-${activeProject.id}`;
                const leaderName =
                  projectHead && projectHead.id !== dept?.departmentCeoAgent?.id
                    ? projectHead.name
                    : activeProject.name;
                seen.add(leaderId);
                items.push({
                  id: leaderId,
                  name: leaderName,
                  roleLabel: projectHead?.title || 'Project Head',
                  isLeader: true,
                  member: projectHead,
                  defaultAssistantId: projectHead?.linkedAssistantId,
                  defaultBackend: projectHead?.assistant_backend || projectHead?.executionEngine,
                });

                for (const teamId of activeProject.teamIds ?? []) {
                  const team = deptTeams.find((tItem) => tItem.id === teamId);
                  if (!team) continue;
                  for (const spec of team.specialistMembers ?? []) {
                    if (!spec || seen.has(spec.id)) continue;
                    seen.add(spec.id);
                    items.push({
                      id: spec.id,
                      name: spec.name,
                      roleLabel: spec.title || spec.role || 'Specialist',
                      isLeader: false,
                      teamId: team.id,
                      member: spec,
                      defaultAssistantId: spec.linkedAssistantId,
                      defaultBackend: spec.assistant_backend || spec.executionEngine,
                    });
                  }
                  if (team.teamLeadAgent && !seen.has(team.teamLeadAgent.id)) {
                    const isGeneric = team.teamLeadAgent.name.trim().toLowerCase() === 'team lead';
                    if (!isGeneric || team.repoUrl || (team.specialistMembers?.length ?? 0) === 0) {
                      seen.add(team.teamLeadAgent.id);
                      items.push({
                        id: team.teamLeadAgent.id,
                        name: isGeneric ? `${team.name} Lead` : team.teamLeadAgent.name,
                        roleLabel: team.teamLeadAgent.title || 'Team Lead',
                        isLeader: false,
                        teamId: team.id,
                        member: team.teamLeadAgent,
                        defaultAssistantId: team.teamLeadAgent.linkedAssistantId,
                        defaultBackend: team.teamLeadAgent.assistant_backend || team.teamLeadAgent.executionEngine,
                      });
                    }
                  }
                }

                for (const memberId of activeProject.memberIds ?? []) {
                  if (seen.has(memberId)) continue;
                  const fromTeams = deptTeams
                    .flatMap((tItem) => [tItem.teamLeadAgent, ...(tItem.specialistMembers ?? [])])
                    .find((m) => m && (m.id === memberId || m.canonicalAgentId === memberId));
                  const fromPool = (members ?? []).find((m) => m.id === memberId || m.canonicalAgentId === memberId);
                  const m = fromTeams || fromPool;
                  if (m && !seen.has(m.id)) {
                    seen.add(m.id);
                    items.push({
                      id: m.id,
                      name: m.name,
                      roleLabel: m.title || m.role || 'Teammate',
                      isLeader: false,
                      teamId: m.assignedTeamIds?.[0],
                      member: m,
                      defaultAssistantId: m.linkedAssistantId,
                      defaultBackend: m.assistant_backend || m.executionEngine,
                    });
                  }
                }
              } else if (parallelLaunchTarget === 'department' && dept) {
                const deptHead = dept.departmentCeoAgent;
                seen.add(deptHead.id);
                items.push({
                  id: deptHead.id,
                  name: deptHead.name || `${dept.name} Head`,
                  roleLabel: deptHead.title || 'Department Head',
                  isLeader: true,
                  member: deptHead,
                  defaultAssistantId: deptHead.linkedAssistantId,
                  defaultBackend: deptHead.assistant_backend || deptHead.executionEngine,
                });
                for (const team of deptTeams) {
                  for (const spec of team.specialistMembers ?? []) {
                    if (!spec || seen.has(spec.id)) continue;
                    seen.add(spec.id);
                    items.push({
                      id: spec.id,
                      name: spec.name,
                      roleLabel: spec.title || spec.role || 'Specialist',
                      isLeader: false,
                      teamId: team.id,
                      member: spec,
                      defaultAssistantId: spec.linkedAssistantId,
                      defaultBackend: spec.assistant_backend || spec.executionEngine,
                    });
                  }
                }
              }
              return items;
            })()}
            cliDefaults={parallelLaunchTarget === 'project' ? activeProject?.cliDefaults : activeDept?.cliDefaults}
            initialCliAssistantId={selectedAssistantId}
            hasExistingBackendTeam={Boolean(
              parallelLaunchTarget === 'project' ? activeProject?.backendTeamId : activeDept?.backendTeamId
            )}
            onCancel={() => setParallelLaunchTarget(null)}
            onSave={async (settings, assignments) => {
              const project = parallelLaunchTarget === 'project' ? activeProject : undefined;
              const department = parallelLaunchTarget === 'department' ? activeDept : undefined;
              if (project) await saveTeamCliDefaults('project', project.id, settings);
              else if (department) await saveTeamCliDefaults('department', department.id, settings);
              else throw new Error(t('common.saveFailed'));
              for (const item of assignments ?? []) {
                const nextModel = item.model ? { modelId: item.model } : undefined;
                if (item.teamId) {
                  updateTeamMember(item.teamId, item.id, {
                    linkedAssistantId: item.assistantId,
                    assistant_backend: item.backend,
                    ...(nextModel ? { model: nextModel } : {}),
                  });
                }
                updateMember(item.id, {
                  linkedAssistantId: item.assistantId,
                  assistant_backend: item.backend,
                  ...(nextModel ? { model: nextModel } : {}),
                });
                if (item.isLeader && activeDept && activeDept.departmentCeoAgent.id === item.id) {
                  await updateDepartment(activeDept.id, {
                    departmentCeoAgent: {
                      ...activeDept.departmentCeoAgent,
                      linkedAssistantId: item.assistantId,
                      assistant_backend: item.backend,
                      ...(nextModel ? { model: nextModel } : {}),
                    },
                  });
                }
              }
            }}
            onConfirm={async ({ cliOverrides, startFresh, assignments }) => {
              try {
                for (const item of assignments) {
                  const nextModel = item.model ? { modelId: item.model } : undefined;
                  if (item.teamId) {
                    updateTeamMember(item.teamId, item.id, {
                      linkedAssistantId: item.assistantId,
                      assistant_backend: item.backend,
                      ...(nextModel ? { model: nextModel } : {}),
                    });
                  }
                  updateMember(item.id, {
                    linkedAssistantId: item.assistantId,
                    assistant_backend: item.backend,
                    ...(nextModel ? { model: nextModel } : {}),
                  });
                  if (item.isLeader && activeDept && activeDept.departmentCeoAgent.id === item.id) {
                    await updateDepartment(activeDept.id, {
                      departmentCeoAgent: {
                        ...activeDept.departmentCeoAgent,
                        linkedAssistantId: item.assistantId,
                        assistant_backend: item.backend,
                        ...(nextModel ? { model: nextModel } : {}),
                      },
                    });
                  }
                }

                if (parallelLaunchTarget === 'project' && activeProject) {
                  await openProjectTeamChat(activeProject.id, startFresh ? true : 'switchCli', cliOverrides);
                } else if (parallelLaunchTarget === 'department' && activeDept) {
                  await openDepartmentTeamChat(activeDept.id, startFresh, cliOverrides);
                }
                setParallelLaunchTarget(null);
              } catch (err: unknown) {
                Message.error(
                  t('team.organization.openChatFailed', {
                    defaultValue: 'Failed to open team chat: {{error}}',
                    error: err instanceof Error ? err.message : String(err),
                  })
                );
              }
            }}
          />
        )}
      </div>
      {!isDocked && (
        <OrgChatRightSidebar
          collapsed={rightSiderCollapsed}
          onToggle={togglePaneWorkspace}
          workspacePath={activeWorkspacePath}
          agentName={currentTargetAgent.name}
          agentRole={currentTargetAgent.title || currentTargetAgent.role}
          departmentName={activeDept?.name}
          teamName={activeTeam?.name}
          projectName={activeProject?.name}
          isCeoChat={isCeoChat}
          onOpenWorkspaceFolder={() => void handleOpenWorkspaceFolder()}
          onOpenKnowledge={!isCeoChat ? () => setKnowledgeMember(currentTargetAgent) : undefined}
          onEditTeammate={!isCeoChat ? () => setEditingMember(currentTargetAgent) : undefined}
        />
      )}
    </div>
  );
};

export default React.memo(OrgChatView);
