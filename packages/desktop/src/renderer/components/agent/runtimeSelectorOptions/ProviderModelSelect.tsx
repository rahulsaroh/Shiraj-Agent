import React, { useState } from 'react';
import { Select, Tooltip, type SelectProps } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { ProviderColumns, useProviderColumns, runtimeProvider } from './ProviderColumns';

type ModelOption = { value: string; label: string; group?: string; providerId?: string; description?: string };
type Props = Omit<SelectProps, 'options' | 'onChange'> & {
  models: ModelOption[];
  providerId?: string;
  onChange: (value: string, providerId?: string) => void;
};

/** Use Arco's normal input, clearing, custom values and keyboard selection within the previewed provider. */
export function ProviderModelSelect({ models, providerId, value, onChange, ...props }: Props) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const keyword = query.trim().toLowerCase();
  const grouped = new Map<string, { key: string; title: string; options: ModelOption[] }>();
  const current =
    models.find((m) => m.value === value && m.providerId === providerId) ?? models.find((m) => m.value === value);
  const keyOf = (m: ModelOption) => m.providerId ?? m.group ?? runtimeProvider(m.value)?.key ?? '';
  for (const model of models) {
    const key = keyOf(model);
    const title = model.group || key || t('common.model');
    if (keyword && ![title, model.label, model.value].some((text) => text.toLowerCase().includes(keyword))) continue;
    const group = grouped.get(key) ?? { key, title, options: [] as ModelOption[] };
    group.options.push(model);
    grouped.set(key, group);
  }
  const columns = useProviderColumns(Array.from(grouped.values()), current && keyOf(current));
  const showColumns = models.some((m) => keyOf(m));
  const optionValue = (m: ModelOption) => (m.providerId ? JSON.stringify([m.providerId, m.value]) : m.value);
  return (
    <Select
      {...props}
      value={current ? optionValue(current) : value}
      showSearch
      filterOption={false}
      onInputValueChange={setQuery}
      onVisibleChange={(open) => {
        if (!open) {
          columns.setPreview(undefined);
          setQuery('');
        }
      }}
      renderFormat={() => current?.label ?? String(value ?? '')}
      triggerProps={{ autoAlignPopupWidth: !showColumns, autoFitPosition: true, ...props.triggerProps }}
      dropdownMenuStyle={{ maxHeight: 'min(224px,48vh)' }}
      dropdownRender={(menu) =>
        showColumns ? (
          <ProviderColumns
            {...columns}
            maxRows={Math.min(6, Math.max(0, ...columns.providers.map((group) => group.options.length)))}
          >
            {menu}
          </ProviderColumns>
        ) : (
          menu
        )
      }
      onChange={(next) => {
        const selected = columns.active?.options.find((m) => optionValue(m) === next);
        onChange(selected?.value ?? next, selected?.providerId);
      }}
    >
      {columns.active?.options.map((model) => (
        <Select.Option key={optionValue(model)} value={optionValue(model)}>
          {model.description ? (
            <Tooltip content={model.description} position='right'>
              <span>{model.label}</span>
            </Tooltip>
          ) : (
            model.label
          )}
        </Select.Option>
      ))}
    </Select>
  );
}
