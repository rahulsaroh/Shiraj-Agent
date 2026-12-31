import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Input, Message, Select } from '@arco-design/web-react';
import type { RefInputType } from '@arco-design/web-react/es/Input/interface';
import { Plus } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import { memberHandbook } from '@/common/adapter/ipcBridge';
import { useOrgStore } from '../../organization/store/useOrgStore';
import type { TTeam } from '@/common/types/team/teamTypes';
import type { TeamAssistantInput, ICreateTeamParams } from '@/common/adapter/teamMapper';
import { useAuth } from '@renderer/hooks/context/AuthContext';
import { useLayoutContext } from '@/renderer/hooks/context/LayoutContext';
import AionModal from '@renderer/components/base/AionModal';
import { WorkspaceFolderSelect } from '@renderer/components/workspace';
import { getConversationCreateErrorMessage } from '@renderer/pages/conversation/utils/conversationCreateError';
import { refreshConversationCache } from '@renderer/pages/conversation/utils/conversationCache';
import { mutate as globalMutate } from 'swr';
import type { TeamCliChange } from '@/common/team/teamAdmin';
import {
  getBaseAssistantId,
  isBuiltinAssistant,
  isRuntimeVariantAssistant,
  isSupportedAssistantCli,
} from '@/common/team/assistantRuntimeResolver';
import { useManagedAgentRuntimeCatalog } from '@/renderer/hooks/agent/useManagedAgents';
import { useTeamList } from '../hooks/useTeamList';
import { wouldCreateCycle, resolveChildWorkspace } from '../utils/teamStorage';
import { useTeamAssistantOptions } from '../hooks/useTeamAssistantOptions';
import type { TeamAssistantOption } from './assistantSelectUtils';
import { resolveDefaultTeamAgentModel } from './teamCreateModelResolver';
import TeamAssistantPicker from './memberPicker/TeamAssistantPicker';
import TeamAssistantPickerDropdown from './memberPicker/TeamAssistantPickerDropdown';
import TeamMemberDraftList, {
  type TeamCliOverrideOption,
  type TeamMemberDraft,
} from './memberPicker/TeamMemberDraftList';

// [E2E SYNC] 修改此组件的 DOM 结构（class、标题、关闭按钮等）时，
// 必须同步更新 tests/e2e/cases/teams/team-create.e2e.ts、team-whitelist.e2e.ts、
// team-name-validation.e2e.ts 中的 selector，并立即向上汇报改动情况。
// 注意：迁移到 AionModal variant='standard' 后，关闭按钮为 button[aria-label="Close"]，
// 不再是 .arco-btn-text / .arco-modal-close-icon。
// 窄屏（layout.isMobile，<768px）改为单栏：布局根为 team-create-layout-mobile，
// 助手选择器是锚在 team-create-add-member-btn 上的下拉（选中即关，助手随即出现在下方列表）；
// 桌面双栏为 team-create-layout。
type Props = {
  visible: boolean;
  onClose: () => void;
  onCreated?: (team: TTeam) => void;
  team?: TTeam | null;
  onUpdated?: (team: TTeam) => void;
  defaultParentId?: string | null;
};

const TeamCreateModal: React.FC<Props> = ({ visible, onClose, onCreated, team, onUpdated, defaultParentId }) => {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const layout = useLayoutContext();
  const isMobile = layout?.isMobile ?? false;
  const { assistants: allAssistants } = useTeamAssistantOptions(i18n?.language ?? 'en-US');
  const runtimeCatalog = useManagedAgentRuntimeCatalog();
  const { teams: allTeams } = useTeamList();
  const { activeScope } = useOrgStore();
  const cliOptions = useMemo<TeamCliOverrideOption[]>(
    () =>
      runtimeCatalog
        .filter((agent) => isSupportedAssistantCli(agent) && agent.status !== 'offline')
        .map((agent) => ({
          id: agent.id,
          label: agent.name_i18n?.[i18n?.language ?? 'en-US'] || agent.name || agent.backend || agent.id,
          backend: (agent.backend || agent.agent_type || agent.id).trim(),
        })),
    [runtimeCatalog, i18n?.language]
  );
  const [name, setName] = useState('');
  const [selectedMembers, setSelectedMembers] = useState<TeamMemberDraft[]>([]);
  const [leaderSelectionId, setLeaderSelectionId] = useState<string | undefined>(undefined);
  const [workspace, setWorkspace] = useState('');
  const [parentId, setParentId] = useState<string | null>(null);
  const [departmentRole, setDepartmentRole] = useState<string>('');
  const [description, setDescription] = useState<string>('');
  const [loading, setLoading] = useState(false);
  // 窄屏专用：助手选择器以下拉列表形式，锚在“添加成员”按钮上按需唤出。
  const [assistantDropdownOpen, setAssistantDropdownOpen] = useState(false);
  const nameInputRef = useRef<RefInputType | null>(null);

  const isEdit = Boolean(team);
  const prevVisibleRef = useRef(false);

  const buildEditDrafts = (targetTeam: TTeam): TeamMemberDraft[] =>
    (targetTeam.assistants || []).map((ast) => {
      const baseId = ast.assistant_id ? getBaseAssistantId({ id: ast.assistant_id }) : '';
      const isVariant = Boolean(ast.assistant_id && isRuntimeVariantAssistant({ id: ast.assistant_id }));
      const matching = allAssistants.find((a) => a.id === ast.assistant_id || (baseId && a.id === baseId));
      const assistantOption: TeamAssistantOption = matching ?? {
        id: baseId || ast.assistant_id || ast.slot_id,
        name: ast.assistant_name || '',
        backend: ast.assistant_backend || '',
        icon: ast.icon,
      };
      const backendDiffers = Boolean(
        ast.assistant_backend && matching?.backend && ast.assistant_backend !== matching.backend
      );
      const matchedCli =
        isVariant || backendDiffers
          ? cliOptions.find((opt) => opt.backend === ast.assistant_backend || opt.id === ast.assistant_backend)
          : undefined;
      const variantAgentSuffix = isVariant && ast.assistant_id ? ast.assistant_id.split('--').pop() : undefined;
      const resolvedOverrideAgent =
        matchedCli?.id ??
        (isVariant && variantAgentSuffix
          ? (cliOptions.find((opt) => opt.id.toLowerCase() === variantAgentSuffix.toLowerCase())?.id ??
            variantAgentSuffix)
          : undefined);
      return {
        selectionId: ast.slot_id,
        assistant: assistantOption,
        overrideAgentId: resolvedOverrideAgent,
        overrideBackend: matchedCli?.backend ?? (isVariant || backendDiffers ? ast.assistant_backend : undefined),
      };
    });

  useEffect(() => {
    if (visible && !prevVisibleRef.current) {
      if (team) {
        setName(team.name || '');
        setWorkspace(team.workspace || '');
        setParentId(team.parentId ?? null);
        setDepartmentRole(team.departmentRole ?? '');
        setDescription(team.description ?? '');
        if (team.assistants && team.assistants.length > 0) {
          const drafts = buildEditDrafts(team);
          setSelectedMembers(drafts);
          const leaderSlot = team.leader_assistant_id || team.assistants.find((a) => a.role === 'leader')?.slot_id;
          const leaderDraft = drafts.find((d) => d.selectionId === leaderSlot);
          setLeaderSelectionId(leaderDraft?.selectionId ?? drafts[0]?.selectionId);
        } else {
          setSelectedMembers([]);
          setLeaderSelectionId(undefined);
        }
      } else {
        setName('');
        setSelectedMembers([]);
        setLeaderSelectionId(undefined);
        const initParent = defaultParentId ?? null;
        setParentId(initParent);
        setDepartmentRole('');
        setDescription('');
        if (initParent && allTeams) {
          const parentTeam = allTeams.find((item) => item.id === initParent);
          if (parentTeam?.workspace) {
            setWorkspace(resolveChildWorkspace(parentTeam.workspace, ''));
          } else {
            setWorkspace('');
          }
        } else {
          setWorkspace('');
        }
      }
    }
    prevVisibleRef.current = visible;
  }, [visible, team, allAssistants, cliOptions, defaultParentId, allTeams]);

  // Late catalog hydration in edit mode: enrich existing slots once assistants/CLIs load
  useEffect(() => {
    if (!visible || !team?.assistants?.length) return;
    if (allAssistants.length === 0 && cliOptions.length === 0) return;
    setSelectedMembers((prev) => {
      let changed = false;
      const next = prev.map((draft) => {
        const existing = team.assistants.find((ast) => ast.slot_id === draft.selectionId);
        if (!existing) return draft;
        const baseId = existing.assistant_id ? getBaseAssistantId({ id: existing.assistant_id }) : '';
        const isVariant = Boolean(existing.assistant_id && isRuntimeVariantAssistant({ id: existing.assistant_id }));
        const matching = allAssistants.find((a) => a.id === existing.assistant_id || (baseId && a.id === baseId));
        const backendDiffers = Boolean(
          existing.assistant_backend && matching?.backend && existing.assistant_backend !== matching.backend
        );
        const matchedCli =
          isVariant || backendDiffers
            ? cliOptions.find(
                (opt) => opt.backend === existing.assistant_backend || opt.id === existing.assistant_backend
              )
            : undefined;
        const nextAssistant = matching ?? draft.assistant;
        const nextOverrideAgent = draft.overrideAgentId ?? matchedCli?.id;
        const nextOverrideBackend = draft.overrideBackend ?? matchedCli?.backend;
        const assistantUnchanged =
          nextAssistant.id === draft.assistant.id &&
          nextAssistant.name === draft.assistant.name &&
          nextAssistant.backend === draft.assistant.backend &&
          nextAssistant.agent_id === draft.assistant.agent_id;
        if (
          assistantUnchanged &&
          nextOverrideAgent === draft.overrideAgentId &&
          nextOverrideBackend === draft.overrideBackend
        ) {
          return draft;
        }
        changed = true;
        return {
          ...draft,
          assistant: nextAssistant,
          overrideAgentId: nextOverrideAgent,
          overrideBackend: nextOverrideBackend,
        };
      });
      return changed ? next : prev;
    });
  }, [visible, team, allAssistants, cliOptions]);

  const hasOneLeader = useMemo(
    () => Boolean(leaderSelectionId && selectedMembers.some((member) => member.selectionId === leaderSelectionId)),
    [leaderSelectionId, selectedMembers]
  );

  const parentOptions = useMemo(() => {
    if (!allTeams || allTeams.length === 0) return [];
    return allTeams.filter((t) => {
      if (team && t.id === team.id) return false;
      if (team && wouldCreateCycle(allTeams, team.id, t.id)) return false;
      return true;
    });
  }, [allTeams, team]);

  const handleClose = () => {
    setName('');
    setSelectedMembers([]);
    setLeaderSelectionId(undefined);
    setWorkspace('');
    setParentId(null);
    setDepartmentRole('');
    setDescription('');
    setAssistantDropdownOpen(false);
    onClose();
  };

  const handleSelectAssistant = (assistant: TeamAssistantOption) => {
    const needsBuiltinOverride =
      assistant.team_selectable === false &&
      isBuiltinAssistant({ source: assistant.source as 'builtin' | 'user' | 'generated' });
    const defaultCli = needsBuiltinOverride ? cliOptions[0] : undefined;
    const draft: TeamMemberDraft = {
      selectionId: `${assistant.id}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      assistant,
      overrideAgentId: defaultCli?.id,
      overrideBackend: defaultCli?.backend,
    };
    setSelectedMembers((members) => [...members, draft]);
    setLeaderSelectionId((current) => current ?? draft.selectionId);
  };

  const handleRemoveDraft = (selectionId: string) => {
    const nextMembers = selectedMembers.filter((member) => member.selectionId !== selectionId);
    setSelectedMembers(nextMembers);
    if (leaderSelectionId === selectionId) {
      setLeaderSelectionId(nextMembers[0]?.selectionId);
    }
  };

  const handleCliOverrideChange = (selectionId: string, agentId: string | undefined, backend: string | undefined) => {
    setSelectedMembers((members) =>
      members.map((member) =>
        member.selectionId === selectionId ? { ...member, overrideAgentId: agentId, overrideBackend: backend } : member
      )
    );
  };

  const resolveMemberRuntime = async (member: TeamMemberDraft): Promise<{ assistantId: string; backend?: string }> => {
    let targetAgentId = member.overrideAgentId;
    let targetBackend = member.overrideBackend;
    const needsBuiltinOverride =
      member.assistant.team_selectable === false &&
      isBuiltinAssistant({ source: member.assistant.source as 'builtin' | 'user' | 'generated' });
    if (needsBuiltinOverride && !targetAgentId) {
      const firstOnline = cliOptions[0];
      if (!firstOnline) {
        throw new Error(
          t('team.create.noOnlineCliForBuiltin', {
            defaultValue: 'No online coding agent CLI is available to run this built-in assistant.',
          })
        );
      }
      targetAgentId = firstOnline.id;
      targetBackend = firstOnline.backend;
    }

    if (!targetAgentId || targetAgentId === member.assistant.agent_id) {
      return { assistantId: member.assistant.id, backend: targetBackend ?? member.assistant.backend };
    }
    const resolveFn = typeof window !== 'undefined' ? window.electronAPI?.assistantResolveForRuntime : undefined;
    if (typeof resolveFn !== 'function') {
      throw new Error(
        t('team.create.runtimeResolveFailed', {
          defaultValue: 'Failed to bind assistant runtime.',
        })
      );
    }
    const res = await resolveFn({
      assistantId: member.assistant.id,
      targetAgentId,
    });
    if (!res || !res.success || !res.data?.assistantId) {
      const errMsg = res && 'error' in res ? res.error : undefined;
      throw new Error(
        errMsg ||
          t('team.create.runtimeResolveFailed', {
            defaultValue: 'Failed to bind assistant runtime.',
          })
      );
    }
    return {
      assistantId: res.data.assistantId,
      backend: targetBackend ?? member.assistant.backend,
    };
  };

  const handleSubmit = async () => {
    if (!name.trim()) {
      Message.warning(t('team.create.nameRequired', { defaultValue: 'Please enter a team name' }));
      nameInputRef.current?.focus();
      return;
    }
    if (selectedMembers.length === 0) {
      Message.warning(t('team.create.selectAtLeastOneMember', { defaultValue: 'Select at least one team member' }));
      return;
    }
    if (!hasOneLeader) {
      Message.warning(t('team.create.selectOneLeader', { defaultValue: 'Select one Team Leader' }));
      return;
    }

    if (isEdit && team) {
      setLoading(true);
      try {
        const existingAssistants = team.assistants || [];
        const removedAssistants = existingAssistants.filter(
          (ast) => !selectedMembers.some((m) => m.selectionId === ast.slot_id)
        );
        for (const ast of removedAssistants) {
          try {
            await ipcBridge.team.removeAgent.invoke({ team_id: team.id, slot_id: ast.slot_id });
          } catch (err) {
            console.error('Failed to remove agent:', ast.slot_id, err);
          }
        }

        const newMembers = selectedMembers.filter(
          (m) => !existingAssistants.some((ast) => ast.slot_id === m.selectionId)
        );
        const existingMemberDrafts = selectedMembers.filter((m) =>
          existingAssistants.some((ast) => ast.slot_id === m.selectionId)
        );

        // Apply CLI changes to existing leader/teammate slots in place so their chats continue seamlessly.
        const cliChanges: TeamCliChange[] = [];
        const changedConversationIds: string[] = [];
        for (const draft of existingMemberDrafts) {
          const existing = existingAssistants.find((ast) => ast.slot_id === draft.selectionId);
          if (!existing) continue;
          const { assistantId: resolvedAssistantId, backend: effectiveBackend } = await resolveMemberRuntime(draft);
          const nextBackend = (effectiveBackend || existing.assistant_backend || '').trim().toLowerCase();
          const prevBackend = (existing.assistant_backend || '').trim().toLowerCase();
          const assistantChanged = Boolean(resolvedAssistantId && resolvedAssistantId !== existing.assistant_id);
          const backendChanged = Boolean(nextBackend && prevBackend && nextBackend !== prevBackend);
          if (!assistantChanged && !backendChanged) continue;
          const targetCli = nextBackend || prevBackend;
          if (!targetCli) continue;
          const resolvedModel = await resolveDefaultTeamAgentModel({
            assistant_id: resolvedAssistantId,
            assistant_backend: targetCli,
          });
          cliChanges.push({
            slotId: existing.slot_id,
            from: existing.assistant_backend,
            cli: targetCli,
            model: resolvedModel,
            assistantId: resolvedAssistantId,
          });
          if (existing.conversation_id) {
            changedConversationIds.push(existing.conversation_id);
          }
        }
        if (cliChanges.length > 0) {
          await ipcBridge.team.changeMemberClis.invoke({ id: team.id, changes: cliChanges });
          await Promise.all(
            changedConversationIds.flatMap((cid) => [
              globalMutate(['team-conversation', cid]),
              refreshConversationCache(cid).catch(() => {}),
            ])
          );
          await ipcBridge.team.ensureSession.invoke({ team_id: team.id }).catch(() => {});
        }

        let finalLeaderSlotId = leaderSelectionId;

        for (const member of newMembers) {
          const isLeader = member.selectionId === leaderSelectionId;
          const { assistantId: resolvedAssistantId, backend: effectiveBackend } = await resolveMemberRuntime(member);
          const model = await resolveDefaultTeamAgentModel({
            assistant_id: resolvedAssistantId,
            assistant_backend: effectiveBackend,
          });
          const added = await ipcBridge.team.addAgent.invoke({
            team_id: team.id,
            assistant: {
              role: isLeader ? 'leader' : 'teammate',
              assistant_name: member.assistant.name,
              assistant_id: resolvedAssistantId,
              model,
            },
          });
          if (added?.slot_id) {
            if (isLeader) {
              finalLeaderSlotId = added.slot_id;
            }
            try {
              await memberHandbook.create({
                memberKey: `team:${team.id}:${added.slot_id}`,
                memberName: member.assistant.name,
                role: isLeader ? 'leader' : 'teammate',
                model,
              });
            } catch (hbErr) {
              console.warn('[TeamCreateModal] Failed to create handbook for added teammate:', hbErr);
            }
          }
        }

        if (name.trim() !== team.name) {
          try {
            await ipcBridge.team.renameTeam.invoke({ id: team.id, name: name.trim() });
          } catch (err) {
            console.warn('renameTeam error', err);
          }
        }

        const updatePayload: {
          id: string;
          name: string;
          workspace: string;
          leader_assistant_id: string;
          parent_id?: string | null;
          department_role?: string;
          description?: string;
        } = {
          id: team.id,
          name: name.trim(),
          workspace: workspace.trim(),
          leader_assistant_id: finalLeaderSlotId,
        };
        if (parentId !== undefined && parentId !== null) {
          updatePayload.parent_id = parentId;
        } else if (team.parentId) {
          updatePayload.parent_id = null;
        }
        if (departmentRole.trim()) {
          updatePayload.department_role = departmentRole.trim();
        }
        if (description.trim()) {
          updatePayload.description = description.trim();
        }

        await ipcBridge.team.updateTeam.invoke(updatePayload);

        const updated = await ipcBridge.team.get.invoke({ id: team.id });
        if (updated) {
          onUpdated?.({
            ...updated,
            parentId: parentId ?? null,
            departmentRole: departmentRole.trim() || undefined,
            description: description.trim() || undefined,
          });
        }
        Message.success(t('team.edit.success', { defaultValue: 'Team updated successfully' }));
        handleClose();
      } catch (error) {
        Message.error(getConversationCreateErrorMessage(error, t));
      } finally {
        setLoading(false);
      }
      return;
    }

    const user_id = user?.id ?? 'system_default_user';
    setLoading(true);
    try {
      const resolvedEntries = await Promise.all(
        selectedMembers.map(async (member) => {
          try {
            const { assistantId: resolvedAssistantId, backend: effectiveBackend } = await resolveMemberRuntime(member);
            const model = await resolveDefaultTeamAgentModel({
              assistant_id: resolvedAssistantId,
              assistant_backend: effectiveBackend,
            });
            return [member.selectionId, { assistantId: resolvedAssistantId, model }] as const;
          } catch (error) {
            throw new Error(`${member.assistant.name}: ${getConversationCreateErrorMessage(error, t)}`, {
              cause: error,
            });
          }
        })
      );
      const entryBySelectionId = new Map(resolvedEntries);
      const agents: TeamAssistantInput[] = selectedMembers.map((member) => {
        const entry = entryBySelectionId.get(member.selectionId);
        return {
          role: member.selectionId === leaderSelectionId ? 'leader' : 'teammate',
          assistant_name: member.assistant.name,
          assistant_id: entry?.assistantId ?? member.assistant.id,
          model: entry?.model,
        };
      });

      const createPayload: ICreateTeamParams = {
        user_id,
        name,
        workspace,
        workspace_mode: 'shared',
        agents,
        mode: activeScope,
      };
      if (parentId) {
        createPayload.parentId = parentId;
      }
      if (departmentRole.trim()) {
        createPayload.departmentRole = departmentRole.trim();
      }
      if (description.trim()) {
        createPayload.description = description.trim();
      }

      const newTeam = await ipcBridge.team.create.invoke(createPayload);

      // The platform bridge swallows provider errors and returns a sentinel object
      const result = newTeam as unknown as { __bridgeError?: boolean; message?: string };
      if (result.__bridgeError) {
        Message.error(getConversationCreateErrorMessage(result.message ?? t('team.create.error'), t));
        return;
      }

      if (newTeam && Array.isArray(newTeam.assistants)) {
        for (const ast of newTeam.assistants) {
          if (!ast?.slot_id) continue;
          try {
            await memberHandbook.create({
              memberKey: `team:${newTeam.id}:${ast.slot_id}`,
              memberName: ast.assistant_name,
              role: ast.role,
              model: ast.model,
            });
          } catch (hbErr) {
            console.warn('[TeamCreateModal] Failed to create handbook for teammate:', ast.assistant_name, hbErr);
          }
        }
      }

      onCreated?.({
        ...newTeam,
        parentId: parentId ?? null,
        departmentRole: departmentRole.trim() || undefined,
        description: description.trim() || undefined,
      });
      handleClose();
    } catch (error) {
      Message.error(getConversationCreateErrorMessage(error, t));
    } finally {
      setLoading(false);
    }
  };
  // 助手选择器：桌面端嵌在左栏，窄屏端复用同一份放进底部面板。空态文案与逻辑完全一致。
  const assistantPicker = (
    <>
      {allAssistants.length === 0 ? (
        <div className='flex min-h-112px items-center justify-center rounded-8px border border-dashed border-border-2 bg-fill-1 py-14px text-13px text-t-tertiary'>
          {t('team.create.noSupportedAgents', { defaultValue: 'No supported assistants available' })}
        </div>
      ) : (
        <TeamAssistantPicker
          assistants={allAssistants}
          onSelect={handleSelectAssistant}
          testIdPrefix='team-create-agent'
          density='modal'
        />
      )}
    </>
  );

  // 团队名 + 工作空间：桌面端与窄屏端共用同一份字段（文案、testId、交互一致）。
  const teamFields = (
    <div className='grid grid-cols-[76px_minmax(0,1fr)] items-center gap-x-14px gap-y-10px'>
      <div className='text-14px font-600 leading-21px text-t-secondary'>
        {t('team.create.nameLabel', { defaultValue: 'Team name' })}
        <span className='ms-4px text-danger-6'>*</span>
      </div>
      <div>
        <Input
          ref={nameInputRef}
          placeholder={t('team.create.namePlaceholder', { defaultValue: 'Team name' })}
          value={name}
          onChange={setName}
          data-testid='team-create-name-input'
          className='!h-38px !rounded-8px !text-13px'
        />
      </div>

      <div className='text-14px font-500 leading-21px text-t-secondary'>
        {t('team.create.parentLabel', { defaultValue: 'Parent Dept' })}
      </div>
      <div>
        <Select
          value={parentId ?? ''}
          onChange={(val: string) => {
            const nextParent = val || null;
            setParentId(nextParent);
            if (nextParent && (!workspace || !team)) {
              const pTeam = allTeams?.find((item) => item.id === nextParent);
              if (pTeam?.workspace) {
                setWorkspace(resolveChildWorkspace(pTeam.workspace, name));
              }
            }
          }}
          placeholder={t('team.create.parentPlaceholder', { defaultValue: 'None (Top-Level Department / Root)' })}
          allowClear
          className='!h-38px !rounded-8px !text-13px'
        >
          <Select.Option value=''>
            {t('team.create.noParentOption', { defaultValue: 'None (Top-Level Department / Root)' })}
          </Select.Option>
          {parentOptions.map((candidate) => (
            <Select.Option key={candidate.id} value={candidate.id}>
              {candidate.name} {candidate.departmentRole ? `[${candidate.departmentRole}]` : ''}
            </Select.Option>
          ))}
        </Select>
      </div>

      <div className='text-14px font-500 leading-21px text-t-secondary'>
        {t('team.create.departmentRoleLabel', { defaultValue: 'Role / Dept' })}
      </div>
      <div>
        <Input
          placeholder={t('team.create.departmentRolePlaceholder', {
            defaultValue: 'e.g. Mobile Dev, QA, Core Backend',
          })}
          value={departmentRole}
          onChange={setDepartmentRole}
          className='!h-38px !rounded-8px !text-13px'
        />
      </div>

      <div className='text-14px font-500 leading-21px text-t-secondary'>
        {t('team.create.descriptionLabel', { defaultValue: 'Description' })}
      </div>
      <div>
        <Input
          placeholder={t('team.create.descriptionPlaceholder', {
            defaultValue: 'Sub-team specialization directive',
          })}
          value={description}
          onChange={setDescription}
          className='!h-38px !rounded-8px !text-13px'
        />
      </div>

      <div className='text-14px font-500 leading-21px text-t-secondary'>
        {t('team.create.workspaceLabel', { defaultValue: 'Workspace' })}
      </div>
      <div>
        <WorkspaceFolderSelect
          value={workspace}
          onChange={setWorkspace}
          placeholder={t('team.create.selectFolder', { defaultValue: 'Select folder' })}
          recentLabel={t('team.create.recentLabel', { defaultValue: 'Recent' })}
          chooseDifferentLabel={t('team.create.chooseDifferentFolder', {
            defaultValue: 'Choose a different folder',
          })}
          triggerTestId='team-create-workspace-trigger'
          menuTestId='team-create-workspace-menu'
        />
      </div>
    </div>
  );

  // 桌面端：左右双栏，通栏竖分隔线（保持原样，宽屏不受窄屏改动影响）。
  const desktopBody = (
    <div
      data-testid='team-create-layout'
      className='grid min-h-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)]'
      style={{ height: 'min(54vh, 470px)', minHeight: 390 }}
    >
      <section
        className='flex min-h-0 flex-col border-e border-border-3 px-20px pb-18px pt-12px'
        data-testid='team-create-assistant-pane'
      >
        <div className='mb-12px text-15px font-600 leading-22px text-t-secondary'>
          {t('team.create.allAssistantsWithCount', {
            count: allAssistants.length,
            defaultValue: `All assistants (${allAssistants.length})`,
          })}
        </div>
        {assistantPicker}
      </section>

      <section className='flex min-h-0 flex-col px-20px pb-14px pt-12px' data-testid='team-create-details-pane'>
        <TeamMemberDraftList
          members={selectedMembers}
          leaderSelectionId={leaderSelectionId}
          cliOptions={cliOptions}
          onCliOverrideChange={handleCliOverrideChange}
          onLeaderChange={setLeaderSelectionId}
          onRemove={handleRemoveDraft}
        />
        <div className='mt-14px shrink-0 border-t border-border-2 pt-14px'>{teamFields}</div>
      </section>
    </div>
  );

  // 窄屏端：单栏——只留“已选成员”与团队字段；助手选择器做成锚在“添加成员”按钮上的下拉列表。
  // 选中即关：下拉收起后，用户直接看到助手出现在下方的已选成员列表里（这就是“加成功了”的反馈）。
  const handleSelectFromDropdown = (assistant: TeamAssistantOption) => {
    handleSelectAssistant(assistant);
    setAssistantDropdownOpen(false);
  };
  const addMemberDropdown = (
    <TeamAssistantPickerDropdown
      assistants={allAssistants}
      onSelect={handleSelectFromDropdown}
      visible={assistantDropdownOpen}
      onVisibleChange={setAssistantDropdownOpen}
      testIdPrefix='team-create-agent'
      panelTestId='team-create-assistant-pane'
      emptyText={t('team.create.noSupportedAgents', { defaultValue: 'No supported assistants available' })}
    >
      <Button
        type='outline'
        size='small'
        icon={<Plus theme='outline' size='14' fill='currentColor' />}
        data-testid='team-create-add-member-btn'
        className='!h-30px !rounded-999px !px-12px !text-13px'
      >
        {t('team.addMember.title', { defaultValue: 'Add member' })}
      </Button>
    </TeamAssistantPickerDropdown>
  );
  const mobileBody = (
    <div data-testid='team-create-layout-mobile' className='flex min-h-0 flex-col gap-16px px-20px py-16px'>
      {/* 窄屏无固定高度的父级：给成员列表框一个固定 max-height（同桌面思路），成员变多时框内滚动，
          团队字段区始终留在下方可见。 */}
      <section className='flex min-h-0 flex-col' data-testid='team-create-details-pane'>
        <TeamMemberDraftList
          members={selectedMembers}
          leaderSelectionId={leaderSelectionId}
          cliOptions={cliOptions}
          onCliOverrideChange={handleCliOverrideChange}
          onLeaderChange={setLeaderSelectionId}
          onRemove={handleRemoveDraft}
          headerAction={addMemberDropdown}
          listBoxClassName='!max-h-[38vh]'
        />
      </section>

      <section className='shrink-0'>{teamFields}</section>
    </div>
  );

  return (
    <AionModal
      variant='standard'
      visible={visible}
      onCancel={handleClose}
      className='team-create-modal'
      style={{
        width: isMobile ? 'calc(100vw - 32px)' : 900,
        maxWidth: isMobile ? 'calc(100vw - 32px)' : 'calc(100vw - 72px)',
      }}
      wrapStyle={{ zIndex: 10000 }}
      maskStyle={{ zIndex: 9999 }}
      autoFocus={false}
      unmountOnExit={false}
      // 桌面通栏双栏是团队创建独有的布局：关闭内容区默认内边距，让中间竖分隔线贴边贯穿。
      // 窄屏改为单栏（自带内边距），标题区 / 按钮区 / 居中 / 最大高度均沿用 standard 统一规则。
      contentStyle={{ padding: 0, overflow: 'hidden' }}
      header={{
        title: isEdit
          ? t('team.edit.title', { defaultValue: 'Edit Team' })
          : t('team.create.title', { defaultValue: 'New Team' }),
        subtitle: isEdit
          ? t('team.edit.subtitle', {
              defaultValue: 'Update team settings, workspace folder, and team members.',
            })
          : t('team.create.subtitle', {
              defaultValue:
                'Let multiple AI assistants team up and collaborate. We suggest one team focuses on a single goal — create separate teams for different tasks.',
            }),
        showClose: true,
      }}
      footer={{
        render: () => (
          <div className='flex justify-end gap-10px'>
            <Button onClick={handleClose} className='!h-38px min-w-84px !rounded-8px !px-18px !text-13px'>
              {t('common.cancel', { defaultValue: 'Cancel' })}
            </Button>
            <Button
              type='primary'
              onClick={handleSubmit}
              loading={loading}
              disabled={!name.trim() || selectedMembers.length === 0 || !hasOneLeader}
              className='!h-38px min-w-100px !rounded-8px !px-18px !text-13px'
            >
              {isEdit
                ? t('team.edit.confirm', { defaultValue: 'Save Changes' })
                : t('team.create.confirm', { defaultValue: 'Confirm Create' })}
            </Button>
          </div>
        ),
      }}
    >
      {isMobile ? mobileBody : desktopBody}
    </AionModal>
  );
};

export default TeamCreateModal;
