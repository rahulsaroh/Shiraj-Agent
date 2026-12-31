import { ProviderModelSelect } from '@/renderer/components/agent/runtimeSelectorOptions/ProviderModelSelect';
/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { belongsToProjectRoster, listOrganizationTeammates, listProjectTeamMembers } from '../utils/orgRoster';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Input, Modal, Select, Tag, Message, Notification } from '@arco-design/web-react';
import { Setting } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import {
  MAX_TEAM_DEPTH,
  type OrgAgentMember,
  type OrgDepartmentNode,
  type OrgProject,
  type OrgTeamNode,
} from '@/types/organization';
import {
  applyMergeDepartments,
  createDepartmentShell,
  flattenTeams,
  getTeamSubtreeHeight,
  isTeamDescendant,
} from '../utils/orgCoherence';
import { assistantRuntimeKey, type Assistant } from '@/common/types/agent/assistantTypes';
import { getBaseAssistantId, isRuntimeVariantAssistant } from '@/common/team/assistantRuntimeResolver';
import { ipcBridge } from '@/common';
import { useOrgStore } from '../store/useOrgStore';
import { WorkspaceFolderSelect } from '@renderer/components/workspace';
import { MemberKnowledgePanel, KnowledgeChip } from '@/renderer/components/knowledge';
import { useModelProviderList } from '@/renderer/hooks/agent/useModelProviderList';
import { resolveAvailableOrgModel } from '../utils/modelConfig';
import {
  authorizeOrgWorkspaceFolder,
  requestDepartmentFolder,
  getDefaultDeptPath,
  getDefaultTeamPath,
  getDefaultProjectPath,
} from '../utils/orgPathUtils';

type EditEntityType = 'department' | 'team' | 'member' | 'project' | 'ceo';

type OrgEntityEditModalProps = {
  visible: boolean;
  entity: EditEntityType;
  /** The entity being edited. For members, also pass teamId or projectId via `context`. */
  data: OrgDepartmentNode | OrgTeamNode | OrgAgentMember | OrgProject | import('@/types/organization').RootCEO | null;
  context?: { departmentId?: string; teamId?: string; projectId?: string };
  onClose: () => void;
  onSave?: () => void;
};

export const OrgEntityEditModal: React.FC<OrgEntityEditModalProps> = ({
  visible,
  entity,
  data,
  context = {},
  onClose,
  onSave,
}) => {
  const { t } = useTranslation();
  const {
    addDepartment,
    updateDepartment,
    updateTeamNode,
    updateTeamMember,
    updateMember,
    upsertOrgProject,
    upsertMember,
    members,
    updateRootCeo,
    updateAgentModel,
    removeDepartment,
    removeOrgTeam,
    transferProject,
    transferTeam,
    mergeDepartments,
    removeTeamMember,
    removeMemberFromProject,
    deleteMember,
    deleteOrgProject,
    hierarchy,
    projects: scopedProjects,
    organizationProjects,
    conversations: scopedConversations,
    organizationConversations,
    cronJobs,
  } = useOrgStore();
  const projects = organizationProjects ?? scopedProjects;
  const conversations = organizationConversations ?? scopedConversations;

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [headName, setHeadName] = useState('');
  const [headPrompt, setHeadPrompt] = useState('');
  const [headCliBackend, setHeadCliBackend] = useState('');
  const [headAssistantId, setHeadAssistantId] = useState('');
  const [hrName, setHrName] = useState('');
  const [memberName, setMemberName] = useState('');
  const [memberRole, setMemberRole] = useState('');
  const [memberPrompt, setMemberPrompt] = useState('');
  const [memberMcp, setMemberMcp] = useState('');
  const [isKnowledgePanelOpen, setIsKnowledgePanelOpen] = useState(false);
  const [projectRepoIds, setProjectRepoIds] = useState<string[]>([]);
  const [draftProjectId] = useState(() => `proj-${Date.now()}`);
  const [modelId, setModelId] = useState('');
  const [modelProviderId, setModelProviderId] = useState<string>();
  const selectModel = (id: string, providerId?: string) => {
    setModelId(id ?? '');
    setModelProviderId(providerId);
  };
  const [projectAssistantId, setProjectAssistantId] = useState('');
  const [parentDeptId, setParentDeptId] = useState('');
  const [folderPath, setFolderPath] = useState('');
  const [folderPaths, setFolderPaths] = useState<string[]>([]);
  const [buildCmd, setBuildCmd] = useState('');
  const [runCmd, setRunCmd] = useState('');
  const [projectDeptId, setProjectDeptId] = useState('');
  const [teamDeptId, setTeamDeptId] = useState('');
  const [teamParentId, setTeamParentId] = useState('');
  const [mergeTargetDeptId, setMergeTargetDeptId] = useState('');
  const [memberAssistantId, setMemberAssistantId] = useState('');
  const [reportsToMemberId, setReportsToMemberId] = useState('');
  const [projectMemberIds, setProjectMemberIds] = useState<string[]>([]);
  const [projectStatus, setProjectStatus] = useState<'active' | 'dormant' | 'done'>('active');
  const [pathScopeError, setPathScopeError] = useState<string | null>(null);
  const [assistants, setAssistants] = useState<Assistant[]>([]);

  const masterRoot = hierarchy.rootCeo.workspacePath || null;

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    void ipcBridge.assistants.list
      .invoke()
      .then((list) => {
        if (!cancelled) setAssistants((list as Assistant[]) ?? []);
      })
      .catch(() => {
        if (!cancelled) setAssistants([]);
      });
    return () => {
      cancelled = true;
    };
  }, [visible]);

  useEffect(() => {
    setPathScopeError(null);
  }, [folderPath, folderPaths, entity, masterRoot]);

  const { providers, getAvailableModels, formatModelLabel } = useModelProviderList();

  const configuredModelOptions = useMemo(() => {
    const list: Array<{ label: string; value: string; group?: string; providerId?: string }> = [];
    for (const provider of providers ?? []) {
      const models = getAvailableModels(provider);
      for (const m of models) {
        list.push({
          label: formatModelLabel ? formatModelLabel(provider, m) : `${provider.name} - ${m}`,
          value: m,
          group: provider.name || provider.platform,
          providerId: provider.id,
        });
      }
    }
    if (modelId && !list.some((o) => o.value === modelId)) {
      list.unshift({
        label: `${t('common.customModel', { defaultValue: 'Custom Model' })}: ${modelId}`,
        value: modelId,
        group: t('common.customModel'),
      });
    }
    return list;
  }, [providers, getAvailableModels, formatModelLabel, modelId, t]);

  useEffect(() => {
    if (!visible || !modelId.trim() || !providers || providers.length === 0) return;
    const resolved = resolveAvailableOrgModel({ modelId: modelId.trim(), providerId: modelProviderId }, providers);
    if (resolved && resolved.modelId !== modelId.trim()) {
      selectModel(resolved.modelId, resolved.providerId);
    }
  }, [visible, modelId, modelProviderId, providers]);

  const departmentOptions = useMemo(
    () => hierarchy.departments.map((d) => ({ label: d.name, value: d.id })),
    [hierarchy.departments]
  );

  const parentTeamOptions = useMemo(() => {
    const targetDept = hierarchy.departments.find((d) => d.id === teamDeptId);
    if (!targetDept) return [];
    const currentTeam = entity === 'team' ? (data as OrgTeamNode | null) : null;
    const subtreeHeight = currentTeam ? getTeamSubtreeHeight(currentTeam) : 1;
    const result: Array<{ label: string; value: string; disabled: boolean }> = [];
    const walk = (teams: OrgTeamNode[], depth: number) => {
      for (const candidate of teams) {
        const isCycle = currentTeam ? isTeamDescendant(currentTeam, candidate.id) : false;
        const exceedsDepth = depth + subtreeHeight > MAX_TEAM_DEPTH;
        const prefix = depth > 1 ? `${'  '.repeat(depth - 1)}↳ ` : '';
        result.push({
          label: `${prefix}${candidate.name} (L${depth})`,
          value: candidate.id,
          disabled: isCycle || exceedsDepth,
        });
        if (candidate.subTeams && candidate.subTeams.length > 0) {
          walk(candidate.subTeams, depth + 1);
        }
      }
    };
    walk(targetDept.teams, 1);
    return result;
  }, [hierarchy.departments, teamDeptId, entity, data]);

  const teammates = useMemo(
    () => listOrganizationTeammates(hierarchy.departments, members ?? []),
    [hierarchy.departments, members]
  );

  const cliOptions = useMemo(() => {
    const enabled = (assistants ?? []).filter((a) => a.enabled !== false && !isRuntimeVariantAssistant(a));
    const seen = new Set<string>();
    const options: Array<{ label: string; value: string; assistantId: string; group: string }> = [];
    for (const assistant of enabled) {
      const backend = assistantRuntimeKey(assistant);
      if (seen.has(assistant.id)) continue;
      seen.add(assistant.id);
      options.push({
        label: `${assistant.name} (${backend})`,
        value: backend,
        assistantId: assistant.id,
        group:
          assistant.source === 'generated'
            ? t('team.selector.groupCliAgents', { defaultValue: 'CLI / Coding Agents' })
            : t('team.selector.groupAssistants', { defaultValue: 'Built-in & Custom Assistants' }),
      });
    }
    return options;
  }, [assistants, t]);

  const resolveCliAssistantId = useCallback(
    (backend: string) => cliOptions.find((opt) => opt.value === backend)?.assistantId,
    [cliOptions]
  );

  const assistantOptions = useMemo(() => {
    const list = (assistants ?? [])
      .filter((a) => a.enabled !== false && a.team_selectable !== false)
      .map((a) => ({ label: a.name, value: a.id }));
    const linkedId = (data as OrgAgentMember | null)?.linkedAssistantId;
    if (linkedId && !list.some((o) => o.value === linkedId)) {
      const linked = (assistants ?? []).find((a) => a.id === linkedId);
      list.unshift({ label: linked ? `${linked.name} (unavailable)` : `${linkedId} (missing)`, value: linkedId });
    }
    return list;
  }, [assistants, data]);

  const projectCliOptions = useMemo(() => {
    const options = assistants
      .filter((assistant) => assistant.enabled !== false && !isRuntimeVariantAssistant(assistant))
      .map((assistant) => ({
        label: `${assistant.name} (${assistantRuntimeKey(assistant)})`,
        value: assistant.id,
        group:
          assistant.source === 'generated'
            ? t('team.selector.groupCliAgents', { defaultValue: 'CLI / Coding Agents' })
            : t('team.selector.groupAssistants', { defaultValue: 'Built-in & Custom Assistants' }),
      }));
    if (projectAssistantId && !options.some((option) => option.value === projectAssistantId)) {
      const baseId = getBaseAssistantId({ id: projectAssistantId });
      const matched = assistants.find((a) => a.id === projectAssistantId || a.id === baseId);
      options.unshift({
        label: matched?.name ?? baseId,
        value: projectAssistantId,
        group: t('team.selector.groupAssistants', { defaultValue: 'Built-in & Custom Assistants' }),
      });
    }
    return options;
  }, [assistants, projectAssistantId, t]);

  useEffect(() => {
    if (!visible) return;
    setPathScopeError(null);
    if (!data) {
      setName('');
      setDescription('');
      setHeadName('');
      setHeadPrompt(entity === 'department' ? 'Department CEO' : '');
      setHeadCliBackend(entity === 'department' ? (hierarchy.rootCeo.ceoAgent.assistant_backend ?? '') : '');
      setHeadAssistantId(entity === 'department' ? (hierarchy.rootCeo.ceoAgent.linkedAssistantId ?? '') : '');
      setParentDeptId(entity === 'department' ? 'root-ceo' : '');
      setFolderPath('');
      setFolderPaths([]);
      setMergeTargetDeptId('');
      setProjectRepoIds([]);
      setMemberName('');
      setMemberRole('');
      setMemberPrompt('');
      setMemberMcp('');
      selectModel(
        entity === 'department' ? (hierarchy.rootCeo.ceoAgent.model?.modelId ?? '') : '',
        entity === 'department' ? hierarchy.rootCeo.ceoAgent.model?.providerId : undefined
      );
      setProjectAssistantId('');
      setReportsToMemberId('');
      setMemberAssistantId('');
      return;
    }
    setFolderPath('');
    setFolderPaths([]);
    setProjectDeptId('');
    setTeamDeptId('');
    setTeamParentId('');
    setMergeTargetDeptId('');
    setProjectMemberIds([]);

    if (entity === 'ceo') {
      const rootCeo = hierarchy.rootCeo;
      setName(rootCeo.name);
      setDescription('Chief Executive Command');
      setHeadName(rootCeo.ceoAgent.name);
      setHeadPrompt(rootCeo.ceoAgent.title ?? '');
      selectModel(rootCeo.ceoAgent.model?.modelId ?? '', rootCeo.ceoAgent.model?.providerId);
      setFolderPath(rootCeo.workspacePath ?? '');
    } else if (entity === 'department') {
      const dept = data as OrgDepartmentNode;
      setName(dept.name);
      setDescription(dept.description ?? '');
      setHeadName(dept.departmentCeoAgent.name);
      setHeadPrompt(dept.departmentCeoAgent.title ?? '');
      setHeadCliBackend(dept.departmentCeoAgent.assistant_backend ?? '');
      setHeadAssistantId(dept.departmentCeoAgent.linkedAssistantId ?? '');
      selectModel(dept.departmentCeoAgent.model?.modelId ?? '', dept.departmentCeoAgent.model?.providerId);
      setParentDeptId(dept.parentDepartmentId ?? '');
      setFolderPath(dept.workspacePath ?? '');
    } else if (entity === 'team') {
      const team = data as OrgTeamNode;
      setName(team.name);
      setDescription(team.description ?? '');
      setTeamDeptId(team.departmentId || context.departmentId || '');
      setTeamParentId(team.parentTeamId ?? '');
      setHeadName(team.teamLeadAgent.name);
      setHeadPrompt(team.teamLeadAgent.title ?? '');
      setHeadCliBackend(team.teamLeadAgent.assistant_backend ?? '');
      setHeadAssistantId(team.teamLeadAgent.linkedAssistantId ?? '');
      selectModel(team.teamLeadAgent.model?.modelId ?? '', team.teamLeadAgent.model?.providerId);
      setHrName(team.hrCoordinatorAgent?.name ?? '');
      setFolderPath(team.workspacePath ?? '');
      setFolderPaths(
        team.workspacePaths?.length ? team.workspacePaths : team.workspacePath ? [team.workspacePath] : ['']
      );
    } else if (entity === 'member') {
      setReportsToMemberId(
        teammates.find((person) => person.id === (data as OrgAgentMember).id)?.reportsToMemberId ?? ''
      );
      setMemberAssistantId((data as OrgAgentMember).linkedAssistantId || '');
      const member = data as OrgAgentMember;
      setMemberName(member.name);
      setMemberRole(member.title ?? member.role);
      setMemberPrompt(member.systemPrompt ?? '');
      selectModel(member.model?.modelId ?? '', member.model?.providerId);
      setMemberMcp(member.assistant_backend ?? '');
    } else if (entity === 'project') {
      const project = data as OrgProject;
      setName(project.name);
      setDescription(project.description ?? '');
      setProjectDeptId(project.departmentId);
      setProjectMemberIds(
        project.memberIds?.length
          ? project.memberIds
          : listProjectTeamMembers(
              project,
              hierarchy.departments.find((dept) => dept.id === project.departmentId),
              teammates
            ).map((member) => member.id)
      );
      setFolderPath(project.workspacePath ?? project.path ?? '');
      setFolderPaths(
        project.workspacePaths?.length
          ? project.workspacePaths
          : project.workspacePath || project.path
            ? [project.workspacePath || project.path || '']
            : ['']
      );
      setProjectStatus((project.status ?? 'active') as 'active' | 'dormant' | 'done');
      setProjectRepoIds(project.context?.repos ?? []);
      selectModel(project.model?.modelId ?? '', project.model?.providerId);
      setProjectAssistantId(project.cliDefaults?.leaderAssistantId ?? project.leadAssistantId ?? '');
    }
  }, [visible, data, entity]);

  const handleSave = useCallback(async () => {
    const paths = (entity === 'team' || entity === 'project' ? folderPaths : [folderPath]).filter((path) =>
      path.trim()
    );
    const authorizedPaths: string[] = [];
    if (entity === 'team' || entity === 'project') {
      for (const path of paths) {
        const check = await authorizeOrgWorkspaceFolder(path);
        if (!check.valid) {
          Message.error(check.error || 'Invalid workspace folder');
          setPathScopeError(check.error || 'Invalid workspace folder');
          return;
        }
        authorizedPaths.push(check.resolvedPath || path.trim());
      }
    }

    if (entity === 'ceo') {
      updateRootCeo({
        name: name.trim() || hierarchy.rootCeo.name,
        workspacePath: folderPath.trim() || null,
      });
      const matchedProvider = providers?.find(
        (p) => (!modelProviderId || p.id === modelProviderId) && getAvailableModels(p).includes(modelId)
      );
      updateAgentModel(hierarchy.rootCeo.ceoAgent.id, {
        modelId,
        providerId: matchedProvider?.id,
        modelName: matchedProvider && formatModelLabel ? formatModelLabel(matchedProvider, modelId) : modelId,
      });
      Message.success(t('team.organization.saved', { defaultValue: 'Saved successfully' }));
      onSave?.();
      onClose();
      return;
    }

    if (entity === 'department' && !data) {
      if (!name.trim()) return;
      const trimmedModelId = modelId.trim();
      const matchedProvider = trimmedModelId
        ? providers?.find(
            (provider) =>
              (!modelProviderId || provider.id === modelProviderId) &&
              getAvailableModels(provider).includes(trimmedModelId)
          )
        : undefined;
      const resolvedModel = trimmedModelId
        ? {
            modelId: trimmedModelId,
            providerId: matchedProvider?.id,
            modelName:
              matchedProvider && formatModelLabel ? formatModelLabel(matchedProvider, trimmedModelId) : trimmedModelId,
          }
        : hierarchy.rootCeo.ceoAgent.model;
      let workspacePath = folderPath.trim() || undefined;
      if (workspacePath) {
        const result = await requestDepartmentFolder(workspacePath);
        if (result.success === false) {
          if (result.error) {
            setPathScopeError(result.error);
            Message.error(result.error);
          }
          return;
        }
        workspacePath = result.folder;
      }
      const shell = createDepartmentShell(name.trim(), resolvedModel);
      const nextBackend = headCliBackend.trim() || shell.departmentCeoAgent.assistant_backend;
      const nextAssistantId = headAssistantId || (nextBackend ? resolveCliAssistantId(nextBackend) : undefined);
      await addDepartment({
        ...shell,
        description: description.trim() || undefined,
        parentDepartmentId: parentDeptId.trim() || 'root-ceo',
        ...(workspacePath ? { workspacePath } : {}),
        departmentCeoAgent: {
          ...shell.departmentCeoAgent,
          name: headName.trim() || shell.departmentCeoAgent.name,
          title: headPrompt.trim() || shell.departmentCeoAgent.title,
          assistant_backend: nextBackend,
          linkedAssistantId: nextAssistantId || undefined,
          model: resolvedModel,
          ...(workspacePath ? { workspacePath } : {}),
        },
      });
      Message.success(t('team.organization.departmentSaved', { defaultValue: 'Department saved' }));
      onSave?.();
      onClose();
      return;
    }

    if (entity === 'department' && data) {
      const dept = data as OrgDepartmentNode;
      if (!name.trim()) return;
      const trimmedModelId = modelId.trim();
      const matchedProvider = trimmedModelId
        ? providers?.find(
            (provider) =>
              (!modelProviderId || provider.id === modelProviderId) &&
              getAvailableModels(provider).includes(trimmedModelId)
          )
        : undefined;
      let workspacePath = folderPath.trim() || undefined;
      if (workspacePath && workspacePath !== dept.workspacePath) {
        const result = await requestDepartmentFolder(workspacePath);
        if (result.success === false) {
          if (result.error) Message.error(result.error);
          return;
        }
        workspacePath = result.folder;
      }
      await updateDepartment(dept.id, {
        name: name.trim(),
        description: description.trim() || undefined,
        departmentCeoAgent: {
          ...dept.departmentCeoAgent,
          name: headName.trim() || dept.departmentCeoAgent.name,
          title: headPrompt.trim() || dept.departmentCeoAgent.title,
          assistant_backend: headCliBackend.trim() || undefined,
          linkedAssistantId: headAssistantId || resolveCliAssistantId(headCliBackend.trim()) || undefined,
          model: trimmedModelId
            ? {
                modelId: trimmedModelId,
                providerId: matchedProvider?.id,
                modelName:
                  matchedProvider && formatModelLabel
                    ? formatModelLabel(matchedProvider, trimmedModelId)
                    : trimmedModelId,
              }
            : undefined,
        },
        parentDepartmentId: parentDeptId.trim() || null,
        workspacePath,
      });
      onSave?.();
      onClose();
      return;
    }

    if (entity === 'team' && data && context.teamId) {
      const team = data as OrgTeamNode;
      if (!name.trim()) return;
      const assignedPaths = [...new Set(authorizedPaths)];
      updateTeamNode(team.id, {
        name: name.trim(),
        description: description.trim() || undefined,
        workspacePath: assignedPaths[0] || null,
        workspacePaths: assignedPaths,
        teamLeadAgent: {
          ...team.teamLeadAgent,
          name: headName.trim() || team.teamLeadAgent.name,
          title: headPrompt.trim() || team.teamLeadAgent.title,
          assistant_backend: headCliBackend.trim() || undefined,
          linkedAssistantId: headAssistantId || resolveCliAssistantId(headCliBackend.trim()) || undefined,
          model: modelId.trim() ? { modelId: modelId.trim(), providerId: modelProviderId } : team.teamLeadAgent.model,
        },
        ...(team.hrCoordinatorAgent
          ? {
              hrCoordinatorAgent: {
                ...team.hrCoordinatorAgent,
                name: hrName.trim() || team.hrCoordinatorAgent.name,
              },
            }
          : {}),
      });
      const nextDeptId = teamDeptId || team.departmentId;
      const nextParentId = teamParentId || null;
      const currentParentId = team.parentTeamId ?? null;
      if (nextDeptId !== team.departmentId || nextParentId !== currentParentId) {
        const res = await transferTeam(team.id, nextDeptId, nextParentId);
        if (!res.success) {
          Message.error(res.error);
          return;
        }
      }
      onSave?.();
      onClose();
      return;
    }

    if (entity === 'member') {
      if (!memberName.trim()) return;
      if (data) {
        const member = data as OrgAgentMember;
        const targetTeamId = context.teamId || member.assignedTeamIds?.[0];
        if (targetTeamId) {
          updateTeamMember(targetTeamId, member.id, {
            name: memberName.trim(),
            reportsToMemberId,
            linkedAssistantId: memberAssistantId || undefined,
            systemPrompt: memberPrompt.trim() || undefined,
            role: (memberRole.trim() || member.role) as OrgAgentMember['role'],
            model: modelId.trim() ? { modelId: modelId.trim(), providerId: modelProviderId } : undefined,
            assistant_backend: memberMcp.trim() || undefined,
          });
        }
        updateMember(member.id, {
          name: memberName.trim(),
          reportsToMemberId,
          linkedAssistantId: memberAssistantId || undefined,
          systemPrompt: memberPrompt.trim() || undefined,
          role: (memberRole.trim() || member.role) as OrgAgentMember['role'],
          model: modelId.trim() ? { modelId: modelId.trim(), providerId: modelProviderId } : undefined,
          assistant_backend: memberMcp.trim() || undefined,
        });
      } else {
        const newMember: OrgAgentMember = {
          id: `member-${Date.now()}`,
          canonicalAgentId: `canonical-member-${Date.now()}`,
          name: memberName.trim(),
          reportsToMemberId,
          linkedAssistantId: memberAssistantId || undefined,
          role: (memberRole.trim() || 'specialist') as OrgAgentMember['role'],
          title: memberRole.trim() || undefined,
          systemPrompt: memberPrompt.trim() || undefined,
          assignedTeamIds: [],
          departmentId: context.departmentId,
          lastActiveAt: Date.now(),
          status: 'idle',
          model: modelId.trim() ? { modelId: modelId.trim(), providerId: modelProviderId } : undefined,
          assistant_backend: memberMcp.trim() || undefined,
        };
        upsertMember(newMember);
      }
      onSave?.();
      onClose();
      return;
    }

    if (entity === 'project') {
      if (!name.trim() || !projectDeptId) return;
      const assignedPaths = [...new Set(authorizedPaths)];
      const matchedOpt = configuredModelOptions.find(
        (o) => o.value === modelId.trim() && (!modelProviderId || o.providerId === modelProviderId)
      );
      const selectedModel = modelId.trim()
        ? {
            modelId: modelId.trim(),
            providerId: matchedOpt?.providerId,
            modelName: matchedOpt?.label || modelId.trim(),
          }
        : undefined;

      const existingProject = data as OrgProject | null;
      const previousAssistantId =
        existingProject?.cliDefaults?.leaderAssistantId ?? existingProject?.leadAssistantId ?? '';
      const cliDefaults = existingProject?.cliDefaults;
      const resolvedProjectId = existingProject?.id ?? draftProjectId;
      const departmentChanged = Boolean(
        existingProject && projectDeptId && existingProject.departmentId !== projectDeptId
      );
      await upsertOrgProject({
        id: resolvedProjectId,
        name: name.trim(),
        departmentId: projectDeptId,
        teamIds: existingProject?.teamIds ?? [],
        memberIds: projectMemberIds,
        memberSources: Object.fromEntries(projectMemberIds.map((id) => [id, { direct: true }])),
        path: assignedPaths[0] || undefined,
        workspacePath: assignedPaths[0] || null,
        workspacePaths: assignedPaths,
        context: {
          ...(data as OrgProject | null)?.context,
          workspacePaths: assignedPaths,
          repos: projectRepoIds,
        },
        description: description.trim() || undefined,
        status: projectStatus,
        model: selectedModel,
        leadAssistantId: projectAssistantId || undefined,
        cliDefaults:
          (cliDefaults || existingProject?.backendTeamId) && projectAssistantId !== previousAssistantId
            ? {
                ...cliDefaults,
                leaderAssistantId: projectAssistantId || undefined,
                leaderBackend: projectAssistantId ? undefined : 'aionrs',
                leaderModel: undefined,
                leaderSessionMode: undefined,
              }
            : cliDefaults,
        backendTeamId: (data as OrgProject | null)?.backendTeamId,
      });
      if (departmentChanged) {
        await transferProject(resolvedProjectId, projectDeptId);
      }
      onSave?.();
      onClose();
      return;
    }
  }, [
    entity,
    data,
    context.teamId,
    context.departmentId,
    name,
    description,
    headName,
    headPrompt,
    headCliBackend,
    headAssistantId,
    hrName,
    memberName,
    memberRole,
    memberPrompt,
    memberMcp,
    modelId,
    modelProviderId,
    configuredModelOptions,
    projectAssistantId,
    parentDeptId,
    folderPath,
    folderPaths,
    masterRoot,
    buildCmd,
    runCmd,
    projectDeptId,
    teamDeptId,
    teamParentId,
    projectMemberIds,
    reportsToMemberId,
    memberAssistantId,
    resolveCliAssistantId,
    transferTeam,
    transferProject,
    upsertMember,
    projectStatus,
    projectRepoIds,
    draftProjectId,
    addDepartment,
    updateDepartment,
    updateTeamNode,
    updateTeamMember,
    updateMember,
    upsertOrgProject,
    updateRootCeo,
    updateAgentModel,
    hierarchy.rootCeo,
    hierarchy.departments,
    providers,
    getAvailableModels,
    formatModelLabel,
    t,
    onSave,
    onClose,
  ]);

  const isProject = entity === 'project';
  const isMember = entity === 'member';
  const isTeam = entity === 'team';
  const isDept = entity === 'department';
  const isCeo = entity === 'ceo';
  const isRemovableMember = Boolean(
    isMember &&
    context.teamId &&
    hierarchy.departments.some((department) =>
      flattenTeams(department.teams).some(
        (team) => team.id === context.teamId && team.specialistMembers.some((member) => member.id === data?.id)
      )
    )
  );

  const renderFolderList = (paths: string[], setPaths: React.Dispatch<React.SetStateAction<string[]>>) => (
    <div className='flex flex-col gap-6px'>
      {paths.map((path, index) => (
        <div key={`folder-${index}`} className='flex items-center gap-6px'>
          <div className='min-w-0 flex-1'>
            <WorkspaceFolderSelect
              value={path}
              showFullPath={isProject}
              onChange={(nextPath) =>
                setPaths((current) => current.map((item, itemIndex) => (itemIndex === index ? nextPath : item)))
              }
              placeholder={t('team.organization.assignFolder', { defaultValue: 'Choose folder' })}
              recentLabel={t('team.create.recentLabel', { defaultValue: 'Recent' })}
              chooseDifferentLabel={t('team.create.chooseDifferentFolder', { defaultValue: 'Browse folder' })}
            />
          </div>
          {paths.length > 1 && (
            <Button
              size='mini'
              type='text'
              status='danger'
              aria-label={t('common.remove', { defaultValue: 'Remove' })}
              onClick={() => setPaths((current) => current.filter((_, itemIndex) => itemIndex !== index))}
            >
              {t('common.remove', { defaultValue: 'Remove' })}
            </Button>
          )}
        </div>
      ))}
      <Button
        size='mini'
        type='text'
        className='self-start'
        disabled={paths.length >= 20}
        onClick={() => setPaths((current) => (current.length < 20 ? [...current, ''] : current))}
      >
        {t('common.add', { defaultValue: 'Add' })}
      </Button>
    </div>
  );

  const handleDelete = () => {
    if (!data || isCeo) return;
    Modal.confirm({
      title: t('common.delete', { defaultValue: 'Delete' }),
      content: t('team.sider.deleteConfirmContent', { defaultValue: 'This action cannot be undone.' }),
      okText: t('common.delete', { defaultValue: 'Delete' }),
      cancelText: t('common.cancel', { defaultValue: 'Cancel' }),
      okButtonProps: { status: 'danger' },
      onOk: async () => {
        let deleted = false;
        if (isDept) deleted = removeDepartment(data.id);
        else if (isTeam) deleted = removeOrgTeam(data.id);
        else if (isMember && context.teamId) {
          deleted = removeTeamMember(context.teamId, data.id);
        } else if (isMember && context.projectId) {
          removeMemberFromProject(context.projectId, data.id);
          deleted = true;
        } else if (isMember) {
          deleteMember(data.id);
          deleted = true;
        } else if (isProject) {
          deleted = await deleteOrgProject(data.id);
        }
        if (!deleted) {
          Message.error(t('common.deleteFailed', { defaultValue: 'Could not delete this item.' }));
          return;
        }
        Message.success(t('common.deleteSuccess', { defaultValue: 'Deleted successfully' }));
        onSave?.();
        onClose();
      },
    });
  };

  return (
    <>
      <Modal
        title={
          <div className='flex items-center gap-6px'>
            <Setting size={16} theme='outline' />
            <span className='font-bold text-sm text-t-primary'>
              {isCeo ? 'Edit Executive HQ (Root CEO)' : ''}
              {isDept
                ? data
                  ? t('team.organization.editDepartment', { defaultValue: 'Edit Department' })
                  : t('team.organization.addDepartment', { defaultValue: 'Add Department' })
                : ''}
              {isTeam ? 'Edit Team' : ''}
              {isMember ? 'Edit Team Member' : ''}
              {isProject ? t('team.organization.editProject', { defaultValue: 'Edit Project' }) : ''}
            </span>
          </div>
        }
        visible={visible}
        onCancel={onClose}
        onOk={handleSave}
        okText={t('team.organization.save', { defaultValue: 'Save' })}
        cancelText={t('team.organization.cancel', { defaultValue: 'Cancel' })}
        okButtonProps={{ disabled: !name.trim() && !isMember && !isProject ? !name.trim() : false }}
        footer={
          <div className='flex items-center justify-between gap-8px'>
            <div>
              {data && (isDept || isTeam || isRemovableMember || isProject) ? (
                <Button status='danger' onClick={handleDelete}>
                  {t('common.delete', { defaultValue: 'Delete' })}
                </Button>
              ) : null}
            </div>
            <div className='flex items-center gap-8px'>
              <Button onClick={onClose}>{t('team.organization.cancel', { defaultValue: 'Cancel' })}</Button>
              <Button type='primary' disabled={isDept && !name.trim()} onClick={() => void handleSave()}>
                {t('team.organization.save', { defaultValue: 'Save' })}
              </Button>
            </div>
          </div>
        }
      >
        <div className='flex flex-col gap-10px'>
          {isCeo && (
            <>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>HQ Display Name</span>
                <Input value={name} onChange={setName} placeholder='Root Executive HQ' />
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>Global CEO Agent Name</span>
                <Input value={headName} onChange={setHeadName} placeholder='Global Organization CEO' />
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>Title / Role</span>
                <Input value={headPrompt} onChange={setHeadPrompt} placeholder='Chief Executive Officer' />
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>Assigned AI Model (Root Default)</span>
                <ProviderModelSelect
                  value={modelId}
                  onChange={selectModel}
                  placeholder='Select model for Root CEO...'
                  models={configuredModelOptions}
                  providerId={modelProviderId}
                />
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>Master Organization Folder</span>
                <WorkspaceFolderSelect
                  value={folderPath}
                  onChange={setFolderPath}
                  placeholder='Bind master workspace directory...'
                  recentLabel={t('common.recent', { defaultValue: 'Recent' })}
                  chooseDifferentLabel={t('common.chooseFolder', { defaultValue: 'Browse...' })}
                />
              </div>
            </>
          )}
          {isDept && (
            <>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>
                  {t('team.organization.departmentName', { defaultValue: 'Department name' })}
                </span>
                <Input
                  value={name}
                  onChange={setName}
                  autoFocus
                  placeholder={t('team.organization.departmentName', { defaultValue: 'Department name' })}
                />
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>
                  {t('team.organization.description', { defaultValue: 'Description' })}
                </span>
                <Input.TextArea value={description} onChange={setDescription} rows={2} />
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>Head / CEO Agent Name</span>
                <Input value={headName} onChange={setHeadName} />
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>System Prompt / Role</span>
                <Input.TextArea value={headPrompt} onChange={setHeadPrompt} rows={2} />
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>
                  {t('team.organization.assignedCli', { defaultValue: 'Assigned CLI' })}
                </span>
                <Select
                  value={headCliBackend || undefined}
                  onChange={(val) => {
                    const nextBackend = val ?? '';
                    setHeadCliBackend(nextBackend);
                    setHeadAssistantId(nextBackend ? (resolveCliAssistantId(nextBackend) ?? '') : '');
                  }}
                  allowClear
                  showSearch
                  placeholder={t('team.organization.defaultCli', { defaultValue: 'Agent default' })}
                >
                  {cliOptions.map((opt) => (
                    <Select.Option key={opt.value} value={opt.value}>
                      {opt.label}
                    </Select.Option>
                  ))}
                </Select>
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>Assigned AI Bot Model</span>
                <ProviderModelSelect
                  value={modelId || undefined}
                  onChange={selectModel}
                  allowClear
                  placeholder={t('team.organization.inheritModel', { defaultValue: 'Inherit from Root CEO / default' })}
                  models={configuredModelOptions}
                  providerId={modelProviderId}
                />
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>Parent Department</span>
                <Select value={parentDeptId} onChange={setParentDeptId} allowClear placeholder='Top-level (Root CEO)'>
                  {departmentOptions.map((opt) => (
                    <Select.Option key={opt.value} value={opt.value}>
                      {opt.label}
                    </Select.Option>
                  ))}
                </Select>
              </div>
              <div className='flex flex-col gap-4px'>
                <div className='flex items-center justify-between'>
                  <span className='text-xs text-t-secondary'>Department Workspace Folder Path</span>
                  {masterRoot && name.trim() && (
                    <Button
                      size='mini'
                      type='text'
                      onClick={() => setFolderPath(getDefaultDeptPath(masterRoot, name))}
                      className='!text-xs !h-20px !px-4px text-primary'
                    >
                      Auto-scaffold in Master Root
                    </Button>
                  )}
                </div>
                <div className='flex items-center gap-6px'>
                  <WorkspaceFolderSelect
                    value={folderPath}
                    onChange={setFolderPath}
                    placeholder='Choose subfolder within master root...'
                    recentLabel='Recent'
                    chooseDifferentLabel='Browse Folder...'
                  />
                </div>
                {pathScopeError ? (
                  <span className='text-xs text-danger font-mono'>{pathScopeError}</span>
                ) : masterRoot ? (
                  <span className='text-xs text-t-tertiary truncate'>
                    Must reside inside master folder: <code className='text-primary'>{masterRoot}</code>
                  </span>
                ) : (
                  <span className='text-xs text-warning'>Organization master folder is not set yet.</span>
                )}
              </div>
              {data && hierarchy.departments.length > 1 && (
                <div className='flex flex-col gap-6px pt-8px border-t border-border-2'>
                  <span className='text-xs text-t-secondary'>
                    {t('team.organization.mergeDepartment', { defaultValue: 'Merge into another department' })}
                  </span>
                  <div className='flex items-center gap-8px'>
                    <Select
                      value={mergeTargetDeptId || undefined}
                      onChange={setMergeTargetDeptId}
                      placeholder={t('team.organization.mergeDepartmentPlaceholder', {
                        defaultValue: 'Select target department to consolidate into',
                      })}
                      className='flex-1'
                      allowClear
                    >
                      {departmentOptions
                        .filter((opt) => opt.value !== (data as OrgDepartmentNode).id)
                        .map((opt) => (
                          <Select.Option key={opt.value} value={opt.value}>
                            {opt.label}
                          </Select.Option>
                        ))}
                    </Select>
                    <Button
                      status='warning'
                      disabled={!mergeTargetDeptId}
                      onClick={() => {
                        const sourceDept = data as OrgDepartmentNode;
                        const targetDept = hierarchy.departments.find((d) => d.id === mergeTargetDeptId);
                        if (!targetDept) return;
                        const preview = applyMergeDepartments({
                          hierarchy,
                          projects,
                          members,
                          conversations,
                          cronJobs,
                          sourceDepartmentId: sourceDept.id,
                          targetDepartmentId: targetDept.id,
                        });
                        Modal.confirm({
                          title: t('team.organization.mergeDepartment', {
                            defaultValue: 'Merge into another department',
                          }),
                          okButtonProps: { disabled: !preview.ok },
                          content: (
                            <>
                              <p>
                                {t('team.organization.mergeDepartmentConfirm', {
                                  source: sourceDept.name,
                                  target: targetDept.name,
                                })}
                              </p>
                              {preview.ok === false && <p className='text-danger'>{preview.error}</p>}
                              {preview.ok && (
                                <ul>
                                  <li>
                                    {t('team.organization.teams')}: {preview.movedTeamsCount}
                                  </li>
                                  <li>
                                    {t('team.organization.projects')}: {preview.movedProjectsCount}
                                  </li>
                                  <li>
                                    {t('team.organization.mergeMembers')}: {preview.movedMembersCount}
                                  </li>
                                  <li>
                                    {t('team.organization.mergeSubdepartments')}: {preview.reparentedDepartmentsCount}
                                  </li>
                                </ul>
                              )}
                            </>
                          ),
                          onOk: async () => {
                            const res = await mergeDepartments(sourceDept.id, targetDept.id);
                            if (res.success) {
                              const notificationId = `department-merge-${sourceDept.id}`;
                              Notification.success({
                                id: notificationId,
                                duration: 0,
                                title: t('team.organization.mergeDepartmentSuccess', {
                                  source: sourceDept.name,
                                  target: targetDept.name,
                                  defaultValue: `Merged "${sourceDept.name}" into "${targetDept.name}".`,
                                }),
                                content: (
                                  <Button
                                    size='small'
                                    onClick={async () => {
                                      Notification.remove(notificationId);
                                      const undo = await res.undo();
                                      if (!undo.success) Message.error(t('team.organization.mergeUndoFailed'));
                                    }}
                                  >
                                    {t('team.organization.mergeUndo')}
                                  </Button>
                                ),
                              });
                              onSave?.();
                              onClose();
                            } else {
                              Message.error(
                                t('team.organization.mergeDepartmentFailed', {
                                  error: res.error,
                                  defaultValue: `Could not merge departments: ${res.error}`,
                                })
                              );
                            }
                          },
                        });
                      }}
                    >
                      {t('team.organization.mergeDepartmentAction', { defaultValue: 'Merge' })}
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}

          {isTeam && (
            <>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>Team Name</span>
                <Input value={name} onChange={setName} autoFocus />
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>
                  {t('team.organization.department', { defaultValue: 'Department' })}
                </span>
                <Select
                  value={teamDeptId}
                  onChange={(val) => {
                    setTeamDeptId(val);
                    setTeamParentId('');
                  }}
                >
                  {departmentOptions.map((opt) => (
                    <Select.Option key={opt.value} value={opt.value}>
                      {opt.label}
                    </Select.Option>
                  ))}
                </Select>
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>
                  {t('team.organization.parentTeam', { defaultValue: 'Parent Team (optional)' })}
                </span>
                <Select
                  value={teamParentId}
                  onChange={(val) => setTeamParentId(val ?? '')}
                  allowClear
                  placeholder={t('team.organization.topLevelTeam', { defaultValue: 'Department root (Level 1)' })}
                >
                  <Select.Option value=''>
                    {t('team.organization.topLevelTeam', { defaultValue: 'Department root (Level 1)' })}
                  </Select.Option>
                  {parentTeamOptions.map((opt) => (
                    <Select.Option key={opt.value} value={opt.value} disabled={opt.disabled}>
                      {opt.label}
                    </Select.Option>
                  ))}
                </Select>
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>
                  {t('team.organization.description', { defaultValue: 'Description' })}
                </span>
                <Input.TextArea value={description} onChange={setDescription} rows={2} />
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>Team Lead / Head Name</span>
                <Input value={headName} onChange={setHeadName} />
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>Team Lead System Prompt</span>
                <Input.TextArea value={headPrompt} onChange={setHeadPrompt} rows={2} />
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>
                  {t('team.organization.assignedCli', { defaultValue: 'Assigned CLI' })}
                </span>
                <Select
                  value={headCliBackend || undefined}
                  onChange={(val) => {
                    const nextBackend = val ?? '';
                    setHeadCliBackend(nextBackend);
                    setHeadAssistantId(nextBackend ? (resolveCliAssistantId(nextBackend) ?? '') : '');
                  }}
                  allowClear
                  showSearch
                  placeholder={t('team.organization.defaultCli', { defaultValue: 'Agent default' })}
                >
                  {cliOptions.map((opt) => (
                    <Select.Option key={opt.value} value={opt.value}>
                      {opt.label}
                    </Select.Option>
                  ))}
                </Select>
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>Assigned AI Bot Model (from App Settings)</span>
                <ProviderModelSelect
                  value={modelId}
                  onChange={selectModel}
                  placeholder='Select AI model'
                  models={configuredModelOptions}
                  providerId={modelProviderId}
                />
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>HR Coordinator Name</span>
                <Input value={hrName} onChange={setHrName} />
              </div>
              <div className='flex flex-col gap-4px'>
                <div className='flex items-center justify-between'>
                  <span className='text-xs text-t-secondary'>
                    {t('team.organization.folder', { defaultValue: 'Workspace folders' })} (
                    {folderPaths.filter((path) => path.trim()).length})
                  </span>
                  {masterRoot && name.trim() && (
                    <Button
                      size='mini'
                      type='text'
                      onClick={() => {
                        const dept = hierarchy.departments.find((d) => d.id === context.departmentId);
                        setFolderPaths([getDefaultTeamPath(masterRoot, dept?.name || 'department', name)]);
                      }}
                      className='!text-xs !h-20px !px-4px text-primary'
                    >
                      Auto-scaffold in Master Root
                    </Button>
                  )}
                </div>
                {renderFolderList(folderPaths, setFolderPaths)}
                {pathScopeError ? (
                  <span className='text-xs text-danger font-mono'>{pathScopeError}</span>
                ) : masterRoot ? (
                  <span className='text-xs text-t-tertiary truncate'>
                    Must reside inside master folder: <code className='text-primary'>{masterRoot}</code>
                  </span>
                ) : null}
              </div>
            </>
          )}

          {isMember && (
            <div className='flex flex-col gap-4px'>
              <label htmlFor='org-member-supervisor'>{t('team.organization.reportsTo')}</label>
              <Select
                id='org-member-supervisor'
                value={reportsToMemberId || undefined}
                onChange={(value) => setReportsToMemberId(value || '')}
                allowClear
                showSearch
              >
                {teammates
                  .filter((person) => !data || !belongsToProjectRoster(person.id, [data as OrgAgentMember], teammates))
                  .map((person) => (
                    <Select.Option key={person.id} value={person.id}>
                      {person.name}
                    </Select.Option>
                  ))}
              </Select>
            </div>
          )}
          {isMember && (
            <>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>Linked Assistant</span>
                <Select
                  value={memberAssistantId || undefined}
                  onChange={(value) => setMemberAssistantId(value || '')}
                  allowClear
                  placeholder='Use a generic profile (no linked assistant)'
                >
                  {assistantOptions.map((opt) => (
                    <Select.Option key={opt.value} value={opt.value}>
                      {opt.label}
                    </Select.Option>
                  ))}
                </Select>
                <span className='text-xs text-t-tertiary'>
                  Delegated work runs this exact assistant with its own instructions, model, and skills.
                </span>
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>Member Name</span>
                <Input value={memberName} onChange={setMemberName} autoFocus />
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>Role</span>
                <Input value={memberRole} onChange={setMemberRole} />
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>System Prompt</span>
                <Input.TextArea value={memberPrompt} onChange={setMemberPrompt} rows={2} />
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>Assigned AI Bot Model (from App Settings)</span>
                <ProviderModelSelect
                  value={modelId}
                  onChange={selectModel}
                  placeholder='Select AI model'
                  models={configuredModelOptions}
                  providerId={modelProviderId}
                />
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>
                  {t('team.organization.assignedCli', { defaultValue: 'Assigned CLI' })}
                </span>
                <Select
                  value={memberMcp || undefined}
                  onChange={(val) => {
                    const nextBackend = val ?? '';
                    setMemberMcp(nextBackend);
                    if (nextBackend) {
                      const matchedAssistantId = resolveCliAssistantId(nextBackend);
                      if (matchedAssistantId) setMemberAssistantId(matchedAssistantId);
                    }
                  }}
                  allowClear
                  showSearch
                  placeholder={t('team.organization.defaultCli', { defaultValue: 'Agent default' })}
                >
                  {cliOptions.map((opt) => (
                    <Select.Option key={opt.value} value={opt.value}>
                      {opt.label}
                    </Select.Option>
                  ))}
                </Select>
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>Shared Departments</span>
                <Tag className='text-xs text-t-tertiary'>{context.departmentId || 'Current department'}</Tag>
              </div>
              {data && 'id' in data && (
                <div className='flex flex-col gap-4px'>
                  <span className='text-xs text-t-secondary'>Knowledge</span>
                  <div className='flex items-center gap-8px'>
                    <KnowledgeChip
                      memberKey={`org:${(data as OrgAgentMember).id}`}
                      memberName={memberName || (data as OrgAgentMember).name}
                      onClick={() => setIsKnowledgePanelOpen(true)}
                      showWhenEmpty
                    />
                  </div>
                </div>
              )}
            </>
          )}

          {isProject && (
            <>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>
                  {t('team.organization.projectName', { defaultValue: 'Project name' })}
                </span>
                <Input value={name} onChange={setName} autoFocus />
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>
                  {t('team.organization.department', { defaultValue: 'Department' })}
                </span>
                <Select value={projectDeptId} onChange={setProjectDeptId}>
                  {departmentOptions.map((opt) => (
                    <Select.Option key={opt.value} value={opt.value}>
                      {opt.label}
                    </Select.Option>
                  ))}
                </Select>
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>{t('team.organization.teammates')}</span>
                <Select
                  mode='multiple'
                  value={projectMemberIds}
                  onChange={setProjectMemberIds}
                  allowClear
                  showSearch
                  placeholder={t('team.organization.selectProjectTeammates')}
                >
                  {teammates.map((member) => (
                    <Select.Option key={member.id} value={member.id}>
                      {member.name}
                    </Select.Option>
                  ))}
                </Select>
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>{t('common.model', { defaultValue: 'Model' })}</span>
                <ProviderModelSelect
                  value={projectAssistantId ? `cli:${projectAssistantId}` : modelId || undefined}
                  onChange={(value, providerId) => {
                    const cli = projectCliOptions.find((option) => `cli:${option.value}` === value);
                    setProjectAssistantId(cli?.value ?? '');
                    selectModel(cli ? '' : (value ?? ''), providerId);
                  }}
                  allowClear
                  placeholder={t('conversation.selectModel', { defaultValue: 'Select or enter custom model...' })}
                  models={[
                    ...projectCliOptions.map((opt) => ({
                      value: 'cli:' + opt.value,
                      label: opt.label,
                      group: opt.group,
                    })),
                    ...configuredModelOptions,
                  ]}
                  providerId={modelProviderId}
                />
              </div>
              <div className='flex flex-col gap-4px'>
                <div className='flex items-center justify-between'>
                  <span className='text-xs text-t-secondary'>
                    {t('team.organization.folder', { defaultValue: 'Workspace folders' })} (
                    {folderPaths.filter((path) => path.trim()).length})
                  </span>
                  {masterRoot && name.trim() && (
                    <Button
                      size='mini'
                      type='text'
                      onClick={() => setFolderPaths([getDefaultProjectPath(masterRoot, name)])}
                      className='!text-xs !h-20px !px-4px text-primary'
                    >
                      Auto-scaffold in Master Root
                    </Button>
                  )}
                </div>
                {renderFolderList(folderPaths, setFolderPaths)}
                {pathScopeError ? (
                  <span className='text-xs text-danger font-mono'>{pathScopeError}</span>
                ) : masterRoot ? (
                  <span className='text-xs text-t-tertiary truncate'>
                    Must reside inside master folder: <code className='text-primary'>{masterRoot}</code>
                  </span>
                ) : null}
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>Build Command</span>
                <Input value={buildCmd} onChange={setBuildCmd} placeholder='e.g. bun run build' />
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>Run Command</span>
                <Input value={runCmd} onChange={setRunCmd} placeholder='e.g. bun run dev' />
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>
                  {t('team.organization.description', { defaultValue: 'Description' })}
                </span>
                <Input.TextArea value={description} onChange={setDescription} rows={2} />
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>Status</span>
                <Select value={projectStatus} onChange={setProjectStatus}>
                  <Select.Option value='active'>
                    {t('team.organization.statusActive', { defaultValue: 'Active' })}
                  </Select.Option>
                  <Select.Option value='dormant'>
                    {t('team.organization.statusDormant', { defaultValue: 'Dormant' })}
                  </Select.Option>
                  <Select.Option value='done'>
                    {t('team.organization.statusDone', { defaultValue: 'Done' })}
                  </Select.Option>
                </Select>
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-xs text-t-secondary'>
                  {t('team.knowledgeRepos.chipLabel', { defaultValue: 'Knowledge' })}
                </span>
                <div className='flex items-center gap-8px'>
                  <KnowledgeChip
                    memberKey={`project:${(data as OrgProject | null)?.id ?? draftProjectId}`}
                    memberName={name || (data as OrgProject | null)?.name || 'Project'}
                    onClick={() => setIsKnowledgePanelOpen(true)}
                    showWhenEmpty
                  />
                </div>
              </div>
            </>
          )}
        </div>
      </Modal>
      {isMember && data && 'id' in data && (
        <MemberKnowledgePanel
          memberKey={`org:${(data as OrgAgentMember).id}`}
          memberName={memberName || (data as OrgAgentMember).name}
          visible={isKnowledgePanelOpen}
          onClose={() => setIsKnowledgePanelOpen(false)}
        />
      )}
      {isProject && (
        <MemberKnowledgePanel
          memberKey={`project:${(data as OrgProject | null)?.id ?? draftProjectId}`}
          memberName={name || (data as OrgProject | null)?.name || 'Project'}
          visible={isKnowledgePanelOpen}
          hideDocumentKnowledge
          onClose={() => setIsKnowledgePanelOpen(false)}
          onSaved={(ids) => setProjectRepoIds(ids)}
        />
      )}
    </>
  );
};

export default React.memo(OrgEntityEditModal);
