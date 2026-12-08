import React, { useState, useMemo, useCallback } from 'react';
import { Button, Input, Modal, Spin, Empty, Tag, Message } from '@arco-design/web-react';
import { Plus, Search, Check } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { AssistantOptionLabel, type TeamAssistantOption } from '@/renderer/pages/team/components/assistantSelectUtils';
import { useOrgAssistantCatalog } from '../hooks/useOrgAssistantCatalog';
import { useOrgStore } from '../store/useOrgStore';
import type { OrgAgentMember, OrgTeamNode } from '@/types/organization';
import { ipcBridge } from '@/common';
import AionModal from '@/renderer/components/base/AionModal';

interface AddAssistantFromCatalogModalProps {
  visible: boolean;
  onClose: () => void;
  team: OrgTeamNode;
  departmentId: string;
  onAdded?: () => void;
}

/** Assistants already linked to a member of this team (by durable assistant link). */
function filterAlreadyAssigned(assistants: TeamAssistantOption[], team: OrgTeamNode): TeamAssistantOption[] {
  const assignedAssistantIds = new Set(
    [team.teamLeadAgent, team.hrCoordinatorAgent, ...(team.specialistMembers || [])]
      .filter((m): m is OrgAgentMember => Boolean(m))
      .map((m) => m.linkedAssistantId)
      .filter((id): id is string => Boolean(id))
  );
  return assistants.filter((a) => !assignedAssistantIds.has(a.id));
}

export const AddAssistantFromCatalogModal: React.FC<AddAssistantFromCatalogModalProps> = ({
  visible,
  onClose,
  team,
  departmentId,
  onAdded,
}) => {
  const { t } = useTranslation();
  const { assistants, loading } = useOrgAssistantCatalog();
  const { addTeamMember, hierarchy } = useOrgStore();
  const [query, setQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);

  const availableAssistants = useMemo(() => {
    const filtered = filterAlreadyAssigned(assistants, team);
    const q = query.trim().toLowerCase();
    if (!q) return filtered;
    return filtered.filter((a) => a.name.toLowerCase().includes(q));
  }, [assistants, team, query]);

  const handleToggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleAddSelected = async () => {
    if (selectedIds.size === 0 || adding) return;
    setAdding(true);
    try {
      const dept = hierarchy.departments.find((d) => d.id === departmentId);
      if (!dept) throw new Error('Department not found');

      // Fetch full assistant definitions so the teammate keeps the real configuration.
      const fullAssistants = (await ipcBridge.assistants.list.invoke()) || [];
      const assistantMap = new Map(fullAssistants.map((a) => [a.id, a]));

      for (const id of selectedIds) {
        const option = assistants.find((a) => a.id === id);
        const full = assistantMap.get(id);
        if (!option) continue;

        const member: OrgAgentMember = {
          id: `member-${id}`,
          canonicalAgentId: `canonical-${id}`,
          name: option.name,
          role: 'specialist',
          title: option.name,
          icon: option.icon,
          assistant_backend: option.backend,
          // Durable link to the real catalog assistant; delegation runs this assistant.
          linkedAssistantId: id,
          assignedTeamIds: [team.id],
          lastActiveAt: Date.now(),
          status: 'idle',
          workspacePath: team.workspacePath || dept.workspacePath,
          departmentId,
          skills: full?.enabled_skills?.length
            ? Array.from(new Set([...(full.enabled_skills || []), ...(full.custom_skill_names || [])]))
            : undefined,
          systemPrompt: full?.context || full?.prompts?.[0] || undefined,
          model: full?.models?.[0] ? { modelId: full.models[0] } : undefined,
        };
        addTeamMember(team.id, member);
      }
      onAdded?.();
      onClose();
    } catch (err) {
      console.error('[AddAssistantFromCatalogModal] Failed to add assistants:', err);
      Message.error(t('team.organization.addFailed', { defaultValue: 'Failed to add assistants' }));
    } finally {
      setAdding(false);
      setSelectedIds(new Set());
    }
  };

  return (
    <AionModal
      title={t('team.organization.addFromCatalog', { defaultValue: 'Add Assistants from Catalog' })}
      visible={visible}
      onCancel={onClose}
      size='xlarge'
      footer={
        <div className='flex items-center justify-end gap-8px'>
          <Button onClick={onClose} disabled={adding}>
            {t('common.cancel', { defaultValue: 'Cancel' })}
          </Button>
          <Button
            type='primary'
            onClick={handleAddSelected}
            disabled={selectedIds.size === 0 || adding}
            loading={adding}
          >
            {selectedIds.size === 1
              ? t('team.organization.addAssistant', { defaultValue: 'Add Assistant' })
              : t('team.organization.addAssistants', {
                  defaultValue: 'Add {{count}} Assistants',
                  count: selectedIds.size,
                })}
          </Button>
        </div>
      }
    >
      <div className='flex flex-col gap-10px'>
        <Input
          placeholder={t('team.organization.searchAssistants', { defaultValue: 'Search assistants by name...' })}
          value={query}
          onChange={(value: string) => setQuery(value)}
          allowClear
          prefix={<Search size={16} />}
          className='w-full'
        />
        <div className='flex-1 min-h-0 max-h-400px overflow-y-auto'>
          {loading ? (
            <div className='flex items-center justify-center h-200px'>
              <Spin size={32} />
            </div>
          ) : availableAssistants.length === 0 ? (
            <Empty
              description={
                query.trim()
                  ? t('team.organization.noSearchResults', { defaultValue: 'No assistants match your search.' })
                  : t('team.organization.allAssigned', {
                      defaultValue: 'All available assistants are already assigned to this team.',
                    })
              }
            />
          ) : (
            <div className='flex flex-col gap-6px'>
              {availableAssistants.map((assistant, index) => {
                const isSelected = selectedIds.has(assistant.id);
                return (
                  <Button
                    key={`${assistant.id}-${index}`}
                    type={isSelected ? 'primary' : 'secondary'}
                    size='large'
                    className={`w-full !h-56px !rounded-8px !px-12px !text-left !justify-start !gap-10px ${
                      isSelected ? 'bg-primary-light-3 border-primary' : 'bg-fill-1 border-border-2'
                    }`}
                    onClick={() => handleToggleSelect(assistant.id)}
                  >
                    <div className='flex items-center gap-10px min-w-0 flex-1'>
                      <span
                        className={`flex size-24px shrink-0 items-center justify-center rounded-6px ${
                          isSelected ? 'bg-primary text-white' : 'bg-fill-2 text-t-tertiary'
                        }`}
                      >
                        {isSelected ? <Check size={14} /> : <Plus size={14} />}
                      </span>
                      <AssistantOptionLabel assistant={assistant} size='large' />
                      {assistant.backend && (
                        <Tag
                          size='small'
                          color={isSelected ? 'white' : 'arcoblue'}
                          className='shrink-0 text-9px font-mono'
                        >
                          {assistant.backend}
                        </Tag>
                      )}
                    </div>
                  </Button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </AionModal>
  );
};

export default AddAssistantFromCatalogModal;
