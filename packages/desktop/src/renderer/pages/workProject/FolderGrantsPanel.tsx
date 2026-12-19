/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { FolderGrant, FolderGrantBridgeAPI } from '@/common/types/run/folderGrant';
import WorkspaceFolderSelect from '@renderer/components/workspace/WorkspaceFolderSelect';
import { Button, Select, Spin, Tag } from '@arco-design/web-react';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import useSWR from 'swr';

type FolderGrantsPanelProps = {
  projectId: string;
  api: FolderGrantBridgeAPI;
};

type GrantStatus = 'active' | 'expired' | 'revoked';

function getGrantStatus(grant: FolderGrant, now: number): GrantStatus {
  if (grant.revokedAt !== undefined) return 'revoked';
  if (grant.expiresAt !== null && grant.expiresAt <= now) return 'expired';
  return 'active';
}

const STATUS_TAG_COLORS: Record<GrantStatus, string> = {
  active: 'green',
  expired: 'orange',
  revoked: 'red',
};

const STATUS_KEYS = {
  active: 'org.folderGrants.statusActive',
  expired: 'org.folderGrants.statusExpired',
  revoked: 'org.folderGrants.statusRevoked',
} as const;

/** Manage per-project folder grants (list active/expired/revoked, create via picker, revoke). */
export default function FolderGrantsPanel({ projectId, api }: FolderGrantsPanelProps) {
  const { t, i18n } = useTranslation();
  const [selectedPath, setSelectedPath] = useState('');
  const [scope, setScope] = useState<'read' | 'write'>('read');
  const [ttlMinutes, setTtlMinutes] = useState<number>(0);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState(false);

  const {
    data: grants,
    error,
    isLoading,
    mutate,
  } = useSWR(projectId ? ['org-folder-grants', projectId] : null, () => api.list(projectId));

  const dates = new Intl.DateTimeFormat(i18n?.language || undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  async function createGrant(): Promise<void> {
    if (!selectedPath || busy) return;
    setBusy(true);
    setActionError(false);
    try {
      await api.create({
        projectId,
        rootPath: selectedPath,
        scope,
        ...(ttlMinutes > 0 ? { ttlMinutes } : {}),
      });
      setSelectedPath('');
      await mutate();
    } catch {
      setActionError(true);
    } finally {
      setBusy(false);
    }
  }

  async function revokeGrant(id: string): Promise<void> {
    if (busy) return;
    setBusy(true);
    setActionError(false);
    try {
      await api.revoke(id);
      await mutate();
    } catch {
      setActionError(true);
    } finally {
      setBusy(false);
    }
  }

  const now = Date.now();

  return (
    <section aria-label={t('org.folderGrants.title')} className='mt-8px'>
      <div className='flex flex-wrap items-center gap-8px'>
        <strong>{t('org.folderGrants.title')}</strong>
        <Button size='mini' disabled={busy} loading={isLoading} onClick={() => void mutate()}>
          {t('common.refresh')}
        </Button>
      </div>
      <div className='mt-6px flex flex-wrap items-center gap-8px'>
        <div className='min-w-220px flex-1'>
          <WorkspaceFolderSelect
            value={selectedPath}
            onChange={setSelectedPath}
            onClear={() => setSelectedPath('')}
            placeholder={t('cron.page.form.selectFolder')}
            recentLabel={t('team.create.recentLabel')}
            chooseDifferentLabel={t('team.create.chooseDifferentFolder')}
          />
        </div>
        <Select
          aria-label={t('org.folderGrants.scopeLabel')}
          size='small'
          className='w-140px'
          value={scope}
          disabled={busy}
          onChange={(value) => setScope(value === 'write' ? 'write' : 'read')}
          options={[
            { label: t('org.folderGrants.scopeRead'), value: 'read' },
            { label: t('org.folderGrants.scopeWrite'), value: 'write' },
          ]}
        />
        <Select
          aria-label={t('org.folderGrants.expiryLabel')}
          size='small'
          className='w-140px'
          value={ttlMinutes}
          disabled={busy}
          onChange={(value) => setTtlMinutes(Number(value))}
          options={[
            { label: t('org.folderGrants.noExpiry'), value: 0 },
            { label: t('org.folderGrants.expiry15m'), value: 15 },
            { label: t('org.folderGrants.expiry1h'), value: 60 },
            { label: t('org.folderGrants.expiry24h'), value: 1440 },
          ]}
        />
        <Button
          type='primary'
          size='small'
          disabled={!selectedPath || busy}
          loading={busy}
          onClick={() => void createGrant()}
        >
          {t('org.folderGrants.grant')}
        </Button>
      </div>
      {isLoading && <Spin className='mt-6px' />}
      {(error || actionError) && <div role='alert'>{t('common.error')}</div>}
      {!isLoading && grants && grants.length === 0 && (
        <div className='mt-4px text-12px text-t-secondary'>{t('org.folderGrants.empty')}</div>
      )}
      {grants && grants.length > 0 && (
        <ul className='m-0 mt-6px list-none p-0'>
          {grants.map((grant) => {
            const status = getGrantStatus(grant, now);
            return (
              <li key={grant.id} className='flex flex-wrap items-center gap-8px py-2px'>
                <span className='break-all'>{grant.rootPath}</span>
                <Tag size='small'>
                  {t(grant.scope === 'write' ? 'org.folderGrants.scopeWrite' : 'org.folderGrants.scopeRead')}
                </Tag>
                <Tag size='small' color={STATUS_TAG_COLORS[status]}>
                  {t(STATUS_KEYS[status])}
                </Tag>
                <span className='text-12px text-t-secondary'>
                  {grant.expiresAt !== null
                    ? t('org.folderGrants.expiresAt', { time: dates.format(grant.expiresAt) })
                    : t('org.folderGrants.noExpiry')}
                </span>
                {status === 'active' && (
                  <Button size='mini' status='danger' disabled={busy} onClick={() => void revokeGrant(grant.id)}>
                    {t('common.revoke')}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
