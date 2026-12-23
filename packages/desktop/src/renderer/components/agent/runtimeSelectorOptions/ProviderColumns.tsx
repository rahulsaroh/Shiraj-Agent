import React, { useState } from 'react';
import { Button } from '@arco-design/web-react';
import { Right } from '@icon-park/react';

type Provider = { key: string; title: string };

/** Read the provider segment only for qualified runtime IDs. */
export function runtimeProvider(id: string) {
  const key = id.match(/^([^/]+)\/[^/]/)?.[1];
  return key ? { key, title: key } : undefined;
}

/** CLI catalogs sometimes supply provider/model IDs without separate provider metadata. */
export function groupRuntimeModels<T extends { id: string }>(models: T[], fallback: string) {
  const groups = new Map<string, Provider & { models: T[] }>();
  for (const model of models) {
    const key = runtimeProvider(model.id)?.key ?? '';
    const group = groups.get(key) ?? { key, title: key || fallback, models: [] as T[] };
    group.models.push(model);
    groups.set(key, group);
  }
  return Array.from(groups.values());
}

/** Keep the saved selection independent of the provider being previewed. */
export function useProviderColumns<T extends Provider>(providers: T[], selectedKey?: string) {
  const [preview, setPreview] = useState<string>();
  const active =
    providers.find((p) => p.key === preview) ?? providers.find((p) => p.key === selectedKey) ?? providers[0];
  return { providers, active, setPreview };
}

/** Shared provider navigation for menus, form fields and touch sheets. */
export function ProviderColumns({
  providers,
  active,
  setPreview,
  children,
  maxRows,
}: ReturnType<typeof useProviderColumns> & { children: React.ReactNode; maxRows?: number }) {
  return (
    <div
      className='grid min-w-0'
      style={{
        width: 'min(460px, calc(100vw - 52px))',
        maxWidth: '100%',
        gridTemplateColumns: '36% minmax(0,1fr)',
        // Keep providers stationary when a bottom-anchored menu switches to a shorter list.
        minHeight: maxRows ? `min(280px,48vh,${maxRows * 36 + 8}px)` : undefined,
      }}
    >
      <div
        className='dropdown-search-scroll overflow-y-auto border-r border-[var(--color-border-2)] pe-4px'
        style={{ maxHeight: 'min(280px, 48vh)' }}
      >
        {providers.map((provider) => (
          <Button
            key={provider.key}
            type='text'
            title={provider.title}
            aria-pressed={provider.key === active?.key}
            className={
              'w-full !flex items-center !justify-between !px-8px !rounded-6px ' +
              (provider.key === active?.key ? '!bg-primary-light-1 !text-t-primary font-600' : '!text-t-secondary')
            }
            onMouseEnter={() => setPreview(provider.key)}
            onFocus={() => setPreview(provider.key)}
            onClick={(event) => {
              event.stopPropagation();
              setPreview(provider.key);
            }}
          >
            <span className='truncate'>{provider.title}</span>
            <Right size={12} className='shrink-0' aria-hidden='true' />
          </Button>
        ))}
      </div>
      <div role='group' aria-label={active?.title} className='min-w-0 ps-4px'>
        {children}
      </div>
    </div>
  );
}
