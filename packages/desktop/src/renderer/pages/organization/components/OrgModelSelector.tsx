/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef } from 'react';
import { Button, Dropdown, Menu, Tooltip } from '@arco-design/web-react';
import { Brain, Down } from '@icon-park/react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import { iconColors } from '@/renderer/styles/colors';
import { useModelProviderList } from '@/renderer/hooks/agent/useModelProviderList';
import {
  RuntimeSelectorModelList,
  type RuntimeSelectorModelGroup,
} from '@/renderer/components/agent/runtimeSelectorOptions';
import type { OrgAgentModelConfig } from '@/types/organization';
import { getModelCapabilityBadges, resolveAvailableOrgModel, type OrgModelCapabilityBadge } from '../utils/modelConfig';

interface OrgModelSelectorProps {
  currentModel?: OrgAgentModelConfig;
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
  onSelectModel,
  disabled = false,
  className,
  label,
}) => {
  const { t } = useTranslation();
  const { providers, getAvailableModels, formatModelLabel } = useModelProviderList();
  const lastFallbackRef = useRef<string | null>(null);

  const modelLookup = useMemo(() => {
    const map = new Map<string, { providerId: string; modelId: string; displayName: string }>();
    for (const provider of providers ?? []) {
      const models = getAvailableModels(provider);
      for (const modelName of models) {
        const compositeKey = `${provider.id}::${modelName}`;
        const label = formatModelLabel ? formatModelLabel(provider, modelName) : modelName;
        map.set(compositeKey, { providerId: provider.id, modelId: modelName, displayName: label });
      }
    }
    return map;
  }, [providers, getAvailableModels, formatModelLabel]);

  const modelGroups: RuntimeSelectorModelGroup[] = useMemo(() => {
    const groups: RuntimeSelectorModelGroup[] = [];
    for (const provider of providers ?? []) {
      const models = getAvailableModels(provider);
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
  }, [providers, getAvailableModels, formatModelLabel, t]);

  useEffect(() => {
    if (disabled || !currentModel?.modelId || !providers || providers.length === 0) return;
    const fallback = resolveAvailableOrgModel(currentModel, providers);
    if (!fallback) return;
    if (fallback.modelId === currentModel.modelId && fallback.providerId === currentModel.providerId) return;
    const fallbackKey = `${currentModel.providerId ?? ''}::${currentModel.modelId}->${fallback.providerId ?? ''}::${fallback.modelId}`;
    if (lastFallbackRef.current === fallbackKey) return;
    lastFallbackRef.current = fallbackKey;
    onSelectModel(fallback);
  }, [currentModel, providers, disabled, onSelectModel]);

  const currentCompositeId = useMemo(() => {
    if (!currentModel?.modelId) return '';
    if (currentModel.providerId) {
      return `${currentModel.providerId}::${currentModel.modelId}`;
    }
    for (const [key, entry] of modelLookup.entries()) {
      if (entry.modelId === currentModel.modelId) return key;
    }
    return currentModel.modelId;
  }, [currentModel, modelLookup]);

  const activeDisplayLabel = useMemo(() => {
    if (!currentModel?.modelId) {
      return t('conversation.selectModel', { defaultValue: 'Select Model' });
    }
    const found = modelLookup.get(currentCompositeId);
    if (found) return found.displayName;
    return currentModel.modelName || currentModel.modelId;
  }, [currentModel, currentCompositeId, modelLookup, t]);

  const handleSelectKey = (id: string) => {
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

  if (disabled) {
    return (
      <Tooltip content={t('conversation.modelDisabled', { defaultValue: 'Model selection disabled' })}>
        <Button
          size='small'
          shape='round'
          className={classNames('!text-11px !h-26px !px-10px flex items-center gap-6px', className)}
          style={{ cursor: 'default' }}
        >
          <Brain theme='outline' size='13' fill={iconColors.secondary} className='shrink-0' />
          <span className='truncate max-w-140px'>{label ?? activeDisplayLabel}</span>
        </Button>
      </Tooltip>
    );
  }

  const modelListNode = (
    <RuntimeSelectorModelList groups={modelGroups} currentModelId={currentCompositeId} onSelect={handleSelectKey} />
  );

  return (
    <Dropdown
      trigger='click'
      droplist={
        <div className='p-6px bg-[var(--color-bg-2)] border border-[var(--color-border-2)] rounded-8px shadow-lg min-w-220px max-w-320px'>
          {modelGroups.length === 0 ? (
            <div className='px-8px py-10px text-11px text-t-tertiary'>
              {t('team.organization.modelNoProviders', {
                defaultValue: 'No models configured in Settings. Add a provider in Settings first.',
              })}
            </div>
          ) : null}
          <Menu className='!max-h-300px !overflow-y-auto'>{modelListNode}</Menu>
        </div>
      }
      position='tl'
    >
      <Button
        size='small'
        shape='round'
        className={classNames(
          '!text-11px !h-26px !px-10px flex items-center gap-6px hover:!border-primary transition-colors',
          className
        )}
      >
        <Brain theme='outline' size='13' fill={iconColors.secondary} className='shrink-0 text-primary' />
        <span className='truncate max-w-160px font-medium'>{label ?? activeDisplayLabel}</span>
        <Down theme='outline' size='11' className='shrink-0 text-t-tertiary' />
      </Button>
    </Dropdown>
  );
};
