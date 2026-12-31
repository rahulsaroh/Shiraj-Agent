/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Dropdown, Menu, Tooltip } from '@arco-design/web-react';
import { Brain, Check, Down, Robot } from '@icon-park/react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import { iconColors } from '@/renderer/styles/colors';
import { useModelProviderList } from '@/renderer/hooks/agent/useModelProviderList';
import {
  composeRuntimeSelectorLabel,
  getCurrentThoughtLevelLabel,
  RuntimeSelectorModelList,
  type RuntimeSelectorModelGroup,
} from '@/renderer/components/agent/runtimeSelectorOptions';
import type { OrgAgentModelConfig } from '@/types/organization';
import type { AcpDerivedOption } from '@/renderer/hooks/agent/useAcpConfigOptions';
import type { AcpModelInfo } from '@/common/types/platform/acpTypes';
import { assistantRuntimeKey, type Assistant } from '@/common/types/agent/assistantTypes';
import { isRuntimeVariantAssistant } from '@/common/team/assistantRuntimeResolver';
import { AgentLogoIcon } from '@/renderer/components/agent/AgentBadge';
import { resolveAssistantAvatar } from '@/renderer/utils/model/assistantAvatar';
import { resolveAssistantName } from '@/renderer/utils/model/assistantDisplay';
import { useConversationAssistants } from '@/renderer/pages/conversation/hooks/useConversationAssistants';
import styles from './teamChat/TeamChat.module.css';
import { getModelCapabilityBadges, resolveAvailableOrgModel, type OrgModelCapabilityBadge } from '../utils/modelConfig';

interface OrgModelSelectorProps {
  currentModel?: OrgAgentModelConfig;
  runtimeModels?: AcpModelInfo['available_models'];
  thoughtLevel?: AcpDerivedOption | null;
  onSelectThoughtLevel?: (value: string, model?: OrgAgentModelConfig) => void;
  allowedProviderModels?: readonly string[];
  onSelectModel: (model: OrgAgentModelConfig) => void;
  disabled?: boolean;
  className?: string;
  label?: string;
}

const BADGE_I18N_KEYS: Record<OrgModelCapabilityBadge, { key: string; defaultValue: string }> = {
  vision: { key: 'team.organization.capVision', defaultValue: 'Vision' },
  tools: { key: 'team.organization.capTools', defaultValue: 'Tools' },
  reasoning: { key: 'team.organization.capReasoning', defaultValue: 'Reasoning' },
  image: { key: 'team.organization.capImage', defaultValue: 'Image' },
};

export const OrgModelSelector: React.FC<OrgModelSelectorProps> = ({
  currentModel,
  runtimeModels,
  thoughtLevel,
  onSelectThoughtLevel,
  allowedProviderModels,
  onSelectModel,
  disabled = false,
  className,
  label,
}) => {
  const { t } = useTranslation();
  const { providers, getAvailableModels, formatModelLabel } = useModelProviderList();
  const lastFallbackRef = useRef<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);

  const modelLookup = useMemo(() => {
    const map = new Map<string, { providerId: string; modelId: string; displayName: string }>();
    if (runtimeModels) return map;
    for (const provider of providers ?? []) {
      const models = getAvailableModels(provider).filter(
        (id) => !allowedProviderModels?.length || allowedProviderModels.includes(id)
      );
      for (const modelName of models) {
        const compositeKey = `${provider.id}::${modelName}`;
        const label = formatModelLabel ? formatModelLabel(provider, modelName) : modelName;
        map.set(compositeKey, { providerId: provider.id, modelId: modelName, displayName: label });
      }
    }
    return map;
  }, [providers, getAvailableModels, formatModelLabel, runtimeModels, allowedProviderModels]);

  const modelGroups: RuntimeSelectorModelGroup[] = useMemo(() => {
    if (runtimeModels) {
      return runtimeModels.length
        ? [
            {
              key: 'runtime',
              title: t('common.model'),
              models: runtimeModels.map((model) => ({
                id: model.id,
                label: model.label || model.id,
                description: model.description,
              })),
            },
          ]
        : [];
    }
    const groups: RuntimeSelectorModelGroup[] = [];
    for (const provider of providers ?? []) {
      const models = getAvailableModels(provider).filter(
        (id) => !allowedProviderModels?.length || allowedProviderModels.includes(id)
      );
      if (models.length === 0) continue;
      groups.push({
        key: provider.id,
        title: provider.name || provider.platform || provider.id,
        models: models.map((modelName) => ({
          id: `${provider.id}::${modelName}`,
          label: formatModelLabel ? formatModelLabel(provider, modelName) : modelName,
          badges: getModelCapabilityBadges(provider, modelName).map(
            (badge) => t(BADGE_I18N_KEYS[badge].key, { defaultValue: BADGE_I18N_KEYS[badge].defaultValue }) as string
          ),
        })),
      });
    }
    return groups;
  }, [providers, getAvailableModels, formatModelLabel, runtimeModels, allowedProviderModels, t]);

  useEffect(() => {
    if (
      runtimeModels ||
      allowedProviderModels ||
      disabled ||
      !currentModel?.modelId ||
      !providers ||
      providers.length === 0
    )
      return;
    const fallback = resolveAvailableOrgModel(currentModel, providers);
    if (!fallback) return;
    if (fallback.modelId === currentModel.modelId && fallback.providerId === currentModel.providerId) return;
    const fallbackKey = `${currentModel.providerId ?? ''}::${currentModel.modelId}->${fallback.providerId ?? ''}::${fallback.modelId}`;
    if (lastFallbackRef.current === fallbackKey) return;
    lastFallbackRef.current = fallbackKey;
    onSelectModel(fallback);
  }, [currentModel, providers, disabled, onSelectModel, runtimeModels, allowedProviderModels]);

  const currentCompositeId = useMemo(() => {
    if (!currentModel?.modelId) return '';
    if (runtimeModels) return currentModel.modelId;
    if (currentModel.providerId) {
      return `${currentModel.providerId}::${currentModel.modelId}`;
    }
    for (const [key, entry] of modelLookup.entries()) {
      if (entry.modelId === currentModel.modelId) return key;
    }
    return currentModel.modelId;
  }, [currentModel, modelLookup, runtimeModels]);

  const activeDisplayLabel = useMemo(() => {
    if (runtimeModels) {
      const selected = runtimeModels.find((model) => model.id === currentModel?.modelId);
      return (
        selected?.label || selected?.id || currentModel?.modelName || currentModel?.modelId || t('common.defaultModel')
      );
    }
    if (!currentModel?.modelId) {
      return allowedProviderModels
        ? t('common.defaultModel')
        : t('conversation.selectModel', { defaultValue: 'Select Model' });
    }
    const found = modelLookup.get(currentCompositeId);
    if (found) return found.displayName;
    return currentModel.modelName || currentModel.modelId;
  }, [currentModel, currentCompositeId, modelLookup, runtimeModels, allowedProviderModels, t]);

  const handleSelectKey = (id: string) => {
    if (runtimeModels) {
      const selected = runtimeModels.find((model) => model.id === id);
      if (selected) onSelectModel({ modelId: selected.id, modelName: selected.label || selected.id });
      return;
    }
    const found = modelLookup.get(id);
    if (found) {
      onSelectModel({
        providerId: found.providerId,
        modelId: found.modelId,
        modelName: found.displayName,
      });
      return;
    }
    if (id.includes('::')) {
      const parts = id.split('::');
      const prov = parts[0];
      const mod = parts.slice(1).join('::');
      onSelectModel({
        providerId: prov,
        modelId: mod,
        modelName: mod,
      });
    }
  };

  const displayLabel = label ?? composeRuntimeSelectorLabel({ modelLabel: activeDisplayLabel, thoughtLevel });
  const showThoughtLevels = Boolean(onSelectThoughtLevel && thoughtLevel?.options.length);
  if (disabled || (runtimeModels && modelGroups.length === 0 && !showThoughtLevels)) {
    const disabledTooltip = t('conversation.modelDisabled', { defaultValue: 'Model selection disabled' });
    return (
      <Tooltip content={disabledTooltip} position='top'>
        <Button
          disabled
          title={disabledTooltip}
          size='small'
          shape='round'
          className={classNames('chatbox-3d-pill !text-xs !h-30px !px-12px flex items-center gap-6px', className)}
          style={{ cursor: 'default' }}
        >
          <Brain theme='outline' size='14' fill={iconColors.secondary} className='shrink-0' />
          <span className='truncate max-w-160px'>{displayLabel}</span>
        </Button>
      </Tooltip>
    );
  }

  const renderThinkingMenu = (model: OrgAgentModelConfig | undefined, selected: boolean) => (
    <Menu.SubMenu
      key={model?.modelId ?? 'default-model'}
      popup
      className={classNames(styles.runtimePickerRow, selected && styles.runtimePickerSelected)}
      triggerProps={{
        trigger: 'click',
        position: 'rt',
        autoFitPosition: true,
        autoAlignPopupMinWidth: false,
        showArrow: false,
        popupAlign: { left: 22, right: 30 },
        className: styles.thinkingLevelPopup,
      }}
      title={
        <span className='flex min-w-0 flex-1 items-center gap-8px'>
          <span
            aria-hidden='true'
            className='flex size-24px shrink-0 items-center justify-center rounded-7px bg-fill-2'
          >
            {selected ? <Check size='14' className='text-primary' /> : <Brain size='13' className='text-t-secondary' />}
          </span>
          <span className='min-w-0 flex-1 truncate text-13px'>{model?.modelName ?? t('common.defaultModel')}</span>
          {selected && thoughtLevel?.currentValue && (
            <span className='shrink-0 rounded-5px bg-primary-light-2 px-5px py-2px text-11px leading-14px text-primary'>
              {getCurrentThoughtLevelLabel(thoughtLevel)}
            </span>
          )}
        </span>
      }
    >
      <Menu.ItemGroup
        title={
          <span className='flex items-center gap-7px'>
            <Brain aria-hidden='true' size='14' className='text-primary' />
            {t('agent.thoughtLevel.label')}
          </span>
        }
      >
        {thoughtLevel?.options.map((option) => (
          <Menu.Item
            key={`${model?.modelId ?? 'default-model'}-thought-level-${option.value}`}
            title={option.description}
            className={classNames(
              styles.runtimePickerRow,
              selected && thoughtLevel.currentValue === option.value && styles.runtimePickerSelected
            )}
            onClick={() => {
              onSelectThoughtLevel?.(option.value, model);
              setPickerOpen(false);
            }}
          >
            <span className='flex w-full items-center justify-between gap-8px text-13px'>
              <span className='truncate'>{option.label}</span>
              {selected && thoughtLevel.currentValue === option.value && (
                <Check aria-hidden='true' size='15' className='shrink-0 text-primary' />
              )}
            </span>
          </Menu.Item>
        ))}
      </Menu.ItemGroup>
    </Menu.SubMenu>
  );
  const modelListNode =
    showThoughtLevels && modelGroups.length === 0 ? (
      renderThinkingMenu(undefined, !currentModel)
    ) : (
      <RuntimeSelectorModelList
        groups={runtimeModels ? undefined : modelGroups}
        models={runtimeModels ? (modelGroups[0]?.models ?? []) : undefined}
        currentModelId={currentCompositeId}
        onSelect={(id) => {
          handleSelectKey(id);
          setPickerOpen(false);
        }}
        renderModelRow={
          showThoughtLevels
            ? (model, selected) => {
                const entry = modelLookup.get(model.id);
                return renderThinkingMenu(
                  {
                    modelId: entry?.modelId ?? model.id,
                    providerId: entry?.providerId,
                    modelName: model.label || model.id,
                  },
                  selected
                );
              }
            : undefined
        }
      />
    );

  return (
    <Dropdown
      trigger='click'
      popupVisible={pickerOpen}
      onVisibleChange={setPickerOpen}
      droplist={
        <div
          className={classNames(
            styles.modelPickerCard,
            runtimeModels && !runtimeModels.some((model) => model.id.includes('/')) ? 'w-286px' : 'w-480px',
            'max-w-[calc(100vw-24px)] overflow-hidden rounded-14px border border-[var(--color-border-2)] bg-popup p-5px shadow-xl'
          )}
        >
          <div className='mx-3px mb-4px flex items-center gap-8px border-b border-[var(--color-border-2)] px-7px pb-8px pt-6px'>
            <Brain aria-hidden='true' size='15' className='text-primary' />
            <span className='text-12px font-600 text-t-primary'>{t('common.model')}</span>
          </div>
          {!runtimeModels && modelGroups.length === 0 ? (
            <div className='px-8px py-10px text-xs text-t-tertiary'>
              {t('team.organization.modelNoProviders', {
                defaultValue: 'No models configured in Settings. Add a provider in Settings first.',
              })}
            </div>
          ) : null}
          <Menu selectedKeys={currentCompositeId ? [currentCompositeId] : []}>{modelListNode}</Menu>
        </div>
      }
      position='tl'
    >
      <Tooltip content={displayLabel} position='top'>
        <Button
          size='small'
          shape='round'
          title={displayLabel}
          className={classNames(
            'chatbox-3d-pill !text-xs !h-30px !px-12px flex items-center gap-6px hover:!border-primary transition-colors',
            className
          )}
        >
          <Brain theme='outline' size='14' fill={iconColors.secondary} className='shrink-0 text-t-secondary' />
          <span className='truncate max-w-180px font-medium text-t-primary'>{displayLabel}</span>
          <Down theme='outline' size='11' className='shrink-0 text-t-tertiary' />
        </Button>
      </Tooltip>
    </Dropdown>
  );
};

export const ORG_CLI_DEFAULT_KEY = '__org_agent_default__';

interface OrgCliSelectorProps {
  /** Pinned assistant for the thread; undefined means "use the agent default". */
  currentAssistantId?: string;
  onSelectAssistant: (assistantId: string | undefined) => void;
  disabled?: boolean;
  label?: string;
  className?: string;
  /** When false the agent-default entry is hidden (quota recovery must pick another CLI). */
  allowDefault?: boolean;
}

/** CLI/assistant picker for org threads; the empty selection falls back to the agent default. */
export const OrgCliSelector: React.FC<OrgCliSelectorProps> = ({
  currentAssistantId,
  onSelectAssistant,
  disabled,
  label,
  className,
  allowDefault = true,
}) => {
  const { t, i18n } = useTranslation();
  const { presetAssistants } = useConversationAssistants();
  const [pickerOpen, setPickerOpen] = useState(false);
  const cliAssistants = useMemo(() => {
    return presetAssistants.filter(
      (assistant) =>
        (assistant.enabled !== false && !isRuntimeVariantAssistant(assistant)) || assistant.id === currentAssistantId
    );
  }, [presetAssistants, currentAssistantId]);
  const generatedCliAssistants = useMemo(
    () => cliAssistants.filter((assistant) => assistant.source === 'generated'),
    [cliAssistants]
  );
  const specialistAssistants = useMemo(
    () => cliAssistants.filter((assistant) => assistant.source !== 'generated'),
    [cliAssistants]
  );
  const activeAssistant = useMemo(
    () => cliAssistants.find((assistant) => assistant.id === currentAssistantId),
    [cliAssistants, currentAssistantId]
  );
  const defaultLabel = t('team.organization.defaultCli');
  const activeLabel = activeAssistant
    ? resolveAssistantName(activeAssistant, i18n.language)
    : currentAssistantId || defaultLabel;

  const renderAssistantRow = (assistant?: Assistant) => {
    const id = assistant?.id ?? ORG_CLI_DEFAULT_KEY;
    const selected = id === (currentAssistantId ?? ORG_CLI_DEFAULT_KEY);
    const name = assistant ? resolveAssistantName(assistant, i18n.language) : defaultLabel;
    const avatar = resolveAssistantAvatar(assistant?.avatar);

    return (
      <Menu.Item
        key={id}
        title={name}
        onClick={() => {
          onSelectAssistant(assistant?.id);
          setPickerOpen(false);
        }}
        className={classNames(
          '!mt-0 !mb-2px !h-38px !rounded-8px !px-7px !leading-normal transition-colors',
          selected
            ? '!bg-primary-light-1 !text-t-primary font-600'
            : '!bg-transparent !text-t-secondary hover:!bg-fill-2 hover:!text-t-primary',
          !assistant && presetAssistants.length > 0 && '!mb-7px'
        )}
      >
        <span className='flex h-full min-w-0 items-center gap-9px'>
          <span
            aria-hidden='true'
            className={classNames(
              'flex size-25px shrink-0 items-center justify-center overflow-hidden rounded-7px',
              assistant ? 'bg-fill-2' : 'bg-primary-light-2 text-primary'
            )}
          >
            {assistant ? (
              <AgentLogoIcon
                backend={assistantRuntimeKey(assistant)}
                agent_name={name}
                agentLogo={avatar.kind === 'fallback' ? undefined : avatar.value}
                agentLogoIsEmoji={avatar.kind === 'emoji'}
              />
            ) : (
              <Robot size='15' />
            )}
          </span>
          <span className='min-w-0 flex-1 truncate text-13px'>{name}</span>
          {selected && <Check aria-hidden='true' size='15' className='me-2px shrink-0 text-primary' />}
        </span>
      </Menu.Item>
    );
  };

  const menu = (
    <div className='w-272px max-w-[calc(100vw-24px)] overflow-hidden rounded-14px border border-[var(--color-border-2)] bg-[var(--color-bg-popup)] p-5px shadow-xl'>
      <div className='mx-3px mb-4px flex items-center gap-8px border-b border-[var(--color-border-2)] px-7px pb-8px pt-6px'>
        <Robot aria-hidden='true' size='15' className='shrink-0 text-primary' />
        <span className='text-12px font-600 text-t-primary'>{t('team.organization.switchCli')}</span>
      </div>
      <Menu
        className='!max-h-316px !overflow-y-auto !bg-transparent !p-2px'
        selectedKeys={[currentAssistantId ?? ORG_CLI_DEFAULT_KEY]}
      >
        {allowDefault && renderAssistantRow()}
        {generatedCliAssistants.length > 0 && (
          <Menu.ItemGroup title={t('team.selector.groupCliAgents', { defaultValue: 'CLI / Coding Agents' })}>
            {generatedCliAssistants.map((assistant) => renderAssistantRow(assistant))}
          </Menu.ItemGroup>
        )}
        {specialistAssistants.length > 0 && (
          <Menu.ItemGroup title={t('team.selector.groupAssistants', { defaultValue: 'Built-in & Custom Assistants' })}>
            {specialistAssistants.map((assistant) => renderAssistantRow(assistant))}
          </Menu.ItemGroup>
        )}
      </Menu>
      {presetAssistants.length === 0 && (
        <div className='px-9px py-8px text-xs text-t-tertiary'>{t('team.organization.cliNoneAvailable')}</div>
      )}
    </div>
  );

  const cliLabel = label ?? activeLabel;
  const cliTooltip = disabled
    ? t('team.organization.cliDisabledWhileRunning')
    : `${t('team.organization.switchCli')} · ${cliLabel}`;

  return (
    <Dropdown
      trigger='click'
      droplist={menu}
      position='tl'
      disabled={disabled}
      popupVisible={!disabled && pickerOpen}
      onVisibleChange={setPickerOpen}
    >
      <Tooltip content={cliTooltip} position='top'>
        <Button
          size='small'
          shape='round'
          disabled={disabled}
          aria-label={label ?? t('team.organization.switchCli')}
          title={cliTooltip}
          className={classNames(
            'chatbox-3d-pill sendbox-agent-pill !text-xs !h-30px !px-12px flex items-center gap-6px hover:!border-primary transition-colors',
            className
          )}
        >
          <Robot theme='outline' size='14' fill={iconColors.secondary} className='shrink-0 text-t-secondary' />
          <span className='sendbox-pill-label truncate max-w-150px font-semibold text-t-primary'>{cliLabel}</span>
          <Down theme='outline' size='11' className='shrink-0 text-t-tertiary' />
        </Button>
      </Tooltip>
    </Dropdown>
  );
};
