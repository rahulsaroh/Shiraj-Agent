/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef, useState } from 'react';
import { Alert, Button, Card, Empty, Spin, Switch, Tag, Typography } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import useSWR from 'swr';
import {
  extensions as extensionsIpc,
  type IExtensionInfo,
  type IExtensionPermissionSummary,
} from '@/common/adapter/ipcBridge';
import SettingsPageWrapper from './components/SettingsPageWrapper';

const LEVEL_COLORS: Record<IExtensionPermissionSummary['level'], string> = {
  safe: 'green',
  moderate: 'orange',
  dangerous: 'red',
};

type Snapshot = Array<{ name: string; permissions: IExtensionPermissionSummary[] }>;

/** Permission changes between an extension's previous and current snapshot. */
function permissionChanges(
  prev: Snapshot | undefined,
  curr: Snapshot | undefined,
  labels: { granted: string; revoked: string; removed: string }
): Array<{ ext: string; perm: string; change: string }> {
  if (!prev || !curr) return [];
  const changes: Array<{ ext: string; perm: string; change: string }> = [];
  for (const ext of curr) {
    const prevExt = prev.find((p) => p.name === ext.name);
    if (!prevExt) continue;
    for (const perm of ext.permissions) {
      const before = prevExt.permissions.find((p) => p.name === perm.name);
      if (!before) {
        changes.push({ ext: ext.name, perm: perm.name, change: `+ ${perm.level}` });
      } else if (before.level !== perm.level) {
        changes.push({ ext: ext.name, perm: perm.name, change: `${before.level} → ${perm.level}` });
      } else if (before.granted !== perm.granted) {
        changes.push({ ext: ext.name, perm: perm.name, change: perm.granted ? labels.granted : labels.revoked });
      }
    }
    for (const perm of prevExt.permissions) {
      if (!ext.permissions.some((p) => p.name === perm.name)) {
        changes.push({ ext: ext.name, perm: perm.name, change: `- ${labels.removed}` });
      }
    }
  }
  return changes;
}

/** Loaded extensions, their declared permission summaries, and supported enable/disable. */
const ExtensionsSettings: React.FC = () => {
  const { t } = useTranslation();
  const [busyName, setBusyName] = useState<string>();
  const [actionFailed, setActionFailed] = useState(false);
  const { data, error, isLoading, mutate } = useSWR('settings.extensions', async () => {
    const list = await extensionsIpc.getLoadedExtensions.invoke();
    return Promise.all(
      list.map(async (ext) => {
        const [permissions, riskLevel] = await Promise.allSettled([
          extensionsIpc.getPermissions.invoke({ name: ext.name }),
          extensionsIpc.getRiskLevel.invoke({ name: ext.name }),
        ]);
        return Object.assign(ext, {
          permissions: permissions.status === `fulfilled` ? permissions.value : [],
          riskLevel: riskLevel.status === `fulfilled` ? riskLevel.value : undefined,
        });
      })
    );
  });

  const prevSnapshot = useRef<Snapshot | undefined>(undefined);
  const changes =
    prevSnapshot.current && data
      ? permissionChanges(prevSnapshot.current, data, {
          granted: t('settings.extensionPermissionGranted'),
          revoked: t('settings.extensionPermissionRevoked'),
          removed: t('settings.extensionPermissionRemoved'),
        })
      : [];
  if (data) prevSnapshot.current = data.map((ext) => ({ name: ext.name, permissions: ext.permissions }));

  const toggle = async (ext: IExtensionInfo) => {
    setBusyName(ext.name);
    setActionFailed(false);
    try {
      if (ext.enabled) {
        await extensionsIpc.disableExtension.invoke({ name: ext.name });
      } else {
        await extensionsIpc.enableExtension.invoke({ name: ext.name });
      }
      await mutate();
    } catch {
      setActionFailed(true);
    } finally {
      setBusyName(undefined);
    }
  };

  return (
    <SettingsPageWrapper>
      <div className='flex flex-col gap-16px'>
        <div className='flex items-center justify-between gap-12px'>
          <Typography.Title heading={4} className='m-0'>
            {t('settings.extensionsTitle')}
          </Typography.Title>
          <Button size='small' onClick={() => void mutate()} disabled={isLoading || busyName !== undefined}>
            {t('common.refresh')}
          </Button>
        </div>
        {(error || actionFailed) && <Alert type='error' content={t('common.loadFailed')} />}
        {changes.length > 0 && (
          <Alert
            type='warning'
            content={
              <div className='flex flex-col gap-2px'>
                <Typography.Text style={{ fontWeight: 600 }}>
                  {t('settings.extensionPermissionChanges')}
                </Typography.Text>
                {changes.map((change, i) => (
                  <div key={`${change.ext}:${change.perm}:${i}`}>
                    {change.ext} · {change.perm}: {change.change}
                  </div>
                ))}
              </div>
            }
          />
        )}
        {isLoading && <Spin />}
        {!isLoading && data && data.length === 0 && <Empty description={t('settings.extensionsEmpty')} />}
        {data && data.length > 0 && (
          <div
            className='grid gap-12px items-start'
            style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))' }}
          >
            {data.map((ext) => (
              <Card key={ext.name} size='small'>
                <div className='flex flex-wrap items-center gap-12px'>
                  <div className='flex-1 min-w-0'>
                    <Typography.Text style={{ fontWeight: 600 }}>{ext.display_name}</Typography.Text>
                    <span className='ml-8px text-t-secondary'>
                      {ext.name} · v{ext.version} · {ext.source}
                    </span>
                    {ext.description && <div className='mt-4px text-t-secondary'>{ext.description}</div>}
                  </div>
                  {ext.riskLevel && <Tag>{ext.riskLevel}</Tag>}
                  <Switch
                    checked={ext.enabled}
                    loading={busyName === ext.name}
                    disabled={busyName === ext.name}
                    onChange={() => void toggle(ext)}
                  />
                </div>
                {ext.permissions.length > 0 && (
                  <div className='mt-12px flex flex-wrap gap-8px'>
                    {ext.permissions.map((perm) => (
                      <Tag key={perm.name} color={LEVEL_COLORS[perm.level]}>
                        {perm.name}: {t(`settings.extensionPermission.${perm.level}`)}
                        {!perm.granted ? ` (${t('settings.extensionPermissionNotGranted')})` : ''}
                      </Tag>
                    ))}
                  </div>
                )}
              </Card>
            ))}
          </div>
        )}
      </div>
    </SettingsPageWrapper>
  );
};

export default ExtensionsSettings;
