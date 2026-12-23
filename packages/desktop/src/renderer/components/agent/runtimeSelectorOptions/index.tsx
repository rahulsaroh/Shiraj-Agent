/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ProviderColumns, useProviderColumns, groupRuntimeModels } from './ProviderColumns';
import type { AcpConfigSetStatus, AcpDerivedOption } from '@/renderer/hooks/agent/useAcpConfigOptions';
import AionInlineSearchInput from '@/renderer/components/base/AionInlineSearchInput';
import { Menu, Tooltip } from '@arco-design/web-react';
import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

/** Above this option count a dropdown list gains a search box. Shared by every searchable dropdown. */
export const DROPDOWN_SEARCH_THRESHOLD = 5;

/** Trigger props for a Menu.SubMenu: fly out to the left, auto-flip when there is no room. */
export const RUNTIME_SUBMENU_TRIGGER_PROPS = { position: 'lt', autoFitPosition: true } as const;

type RuntimeSelectorModel = { id: string; label?: string; description?: string; badges?: string[] };

/** A titled group of models (e.g. one provider), used by the grouped model list. */
export type RuntimeSelectorModelGroup = { key: string; title: string; models: RuntimeSelectorModel[] };

const matchesModelQuery = (model: RuntimeSelectorModel, keyword: string): boolean =>
  Boolean(model.label?.toLowerCase().includes(keyword) || model.id.toLowerCase().includes(keyword));

export const getCurrentThoughtLevelLabel = (thoughtLevel: AcpDerivedOption | null | undefined): string => {
  if (!thoughtLevel) return '';
  return (
    thoughtLevel.options.find((item) => item.value === thoughtLevel.currentValue)?.label ||
    thoughtLevel.currentValue ||
    ''
  );
};

export const composeRuntimeSelectorLabel = ({
  modelLabel,
  thoughtLevel,
}: {
  modelLabel: string;
  thoughtLevel?: AcpDerivedOption | null;
}): string => {
  const thoughtLevelLabel = getCurrentThoughtLevelLabel(thoughtLevel);
  if (!thoughtLevelLabel) return modelLabel;
  return `${modelLabel} · ${thoughtLevelLabel}`;
};

export const isConfigSetting = (setStatus?: AcpConfigSetStatus): boolean => setStatus?.state === 'setting';

export const RuntimeSelectorCheckedItem: React.FC<{
  selected: boolean;
  description?: React.ReactNode;
  children: React.ReactNode;
}> = ({ selected, description, children }) => {
  const content = (
    <div className='flex items-center gap-8px w-full min-w-0'>
      <span aria-hidden='true' className='w-16px shrink-0 text-primary'>
        {selected ? '\u2713' : ''}
      </span>
      <span className='min-w-0 truncate'>{children}</span>
    </div>
  );

  return description ? (
    <Tooltip content={description} position='right'>
      {content}
    </Tooltip>
  ) : (
    content
  );
};

/**
 * Title row for a first-level entry in the two-level runtime selector:
 * `Label ............ currentValue`. Menu.SubMenu renders its own expand arrow,
 * so we must not add another chevron here.
 */
export const RuntimeSelectorSubMenuTitle: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className='flex items-center justify-between gap-8px w-full min-w-0'>
    <span className='shrink-0'>{label}</span>
    <span className='min-w-0 truncate text-t-tertiary'>{value}</span>
  </div>
);

/**
 * Model options with search + fixed-height scroll. Reused by:
 * - the direct dropdown (no thought level) and the model submenu — flat via `models`;
 * - the aionrs selector — provider-grouped via `groups`.
 * Search box shows only when the total model count exceeds DROPDOWN_SEARCH_THRESHOLD;
 * filtering is client-side, case-insensitive on label/id, and spans all groups.
 */
export const RuntimeSelectorModelList: React.FC<{
  models?: RuntimeSelectorModel[];
  groups?: RuntimeSelectorModelGroup[];
  currentModelId?: string | null;
  disabled?: boolean;
  onSelect: (modelId: string) => void;
  renderModelRow?: (model: RuntimeSelectorModel, selected: boolean) => React.ReactElement;
}> = ({ models, groups, currentModelId, disabled = false, onSelect, renderModelRow }) => {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');

  const totalCount = groups ? groups.reduce((sum, group) => sum + group.models.length, 0) : (models?.length ?? 0);
  const showSearch = totalCount > DROPDOWN_SEARCH_THRESHOLD;
  const keyword = query.trim().toLowerCase();

  const catalog = useMemo(() => groups ?? groupRuntimeModels(models ?? [], t('common.model')), [groups, models, t]);
  const filteredGroups = useMemo(
    () =>
      catalog
        .map((group) => ({
          ...group,
          models:
            !keyword || group.title.toLowerCase().includes(keyword)
              ? group.models
              : group.models.filter((model) => matchesModelQuery(model, keyword)),
        }))
        .filter((group) => group.models.length),
    [catalog, keyword]
  );
  const selectedKey = catalog.find((group) => group.models.some((model) => model.id === currentModelId))?.key;
  const columns = useProviderColumns(filteredGroups, selectedKey);
  const grouped = Boolean(groups || catalog.length > 1 || catalog[0]?.key);

  const renderRow = (model: RuntimeSelectorModel) =>
    renderModelRow?.(model, model.id === currentModelId) ?? (
      <Menu.Item
        key={model.id}
        title={model.label || model.id}
        className={model.id === currentModelId ? 'bg-2!' : ''}
        onClick={() => {
          if (!disabled) onSelect(model.id);
        }}
      >
        <RuntimeSelectorCheckedItem selected={model.id === currentModelId} description={model.description}>
          <span className='flex min-w-0 items-center gap-6px'>
            <span className='truncate'>{model.label || model.id}</span>
            {model.badges?.map((badge) => (
              <span
                key={badge}
                className='shrink-0 rounded-4px bg-fill-3 px-4px py-1px text-10px leading-14px text-t-tertiary'
              >
                {badge}
              </span>
            ))}
          </span>
        </RuntimeSelectorCheckedItem>
      </Menu.Item>
    );

  const rows = columns.active?.models.map(renderRow);
  const list = (
    <div
      key={columns.active?.key}
      style={{ maxHeight: 'min(280px,48vh)' }}
      className='dropdown-search-scroll max-h-280px overflow-y-auto min-w-0'
    >
      {rows?.length ? (
        rows
      ) : (
        <div className='px-12px py-10px text-12px text-t-tertiary text-center'>
          {t('agent.model.noResults', { defaultValue: 'No matching models' })}
        </div>
      )}
    </div>
  );
  return (
    <>
      {showSearch ? (
        <div className='px-6px pt-4px pb-6px' style={{ background: 'var(--color-bg-popup)' }}>
          <AionInlineSearchInput
            value={query}
            onChange={setQuery}
            placeholder={t('agent.model.searchPlaceholder', { defaultValue: 'Search models' })}
            data-testid='runtime-selector-model-search'
          />
        </div>
      ) : null}
      {grouped ? (
        <ProviderColumns {...columns} maxRows={Math.max(0, ...filteredGroups.map((group) => group.models.length))}>
          {list}
        </ProviderColumns>
      ) : (
        list
      )}
    </>
  );
};
