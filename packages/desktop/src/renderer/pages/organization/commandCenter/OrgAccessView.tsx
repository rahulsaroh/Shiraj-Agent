/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Empty, Input, InputNumber, Message, Select, Tag } from '@arco-design/web-react';
import { Copy, Delete, FolderOpen, Key, Lock, Plus, Refresh, Save } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type { OrgProject } from '@/types/organization';
import { useOrgStore } from '../store/useOrgStore';
import {
  clearRemoteOrgSession,
  getRemoteOrgMe,
  getRemoteOrgProjects,
  getStoredRemoteOrgToken,
  isRemoteOrgClientMode,
  pairWithOrgHost,
  remoteListDir,
  remoteReadFile,
  remoteWriteFile,
  type RemoteHumanRole,
  type RemoteOrgMeResponse,
} from '../utils/orgRemoteClient';

type HostGrantItem = {
  id: string;
  name: string;
  role: RemoteHumanRole;
  allowedDepartmentIds: string[];
  allowedProjectIds: string[];
  dailyTokenLimit?: number | null;
  createdAt: number;
  revokedAt?: number | null;
  lastSeenAt?: number | null;
};

type DailyUsageItem = {
  dateKey: string;
  grantId: string;
  tokensUsed: number;
  requestsCount: number;
};

type WebuiStatusSnapshot = {
  running: boolean;
  allowRemote?: boolean;
  networkUrl?: string;
  localUrl?: string;
  lanIP?: string;
  port?: number;
};

type RemoteDirEntry = {
  name: string;
  relativePath: string;
  isDirectory: boolean;
};

const ROLE_COLORS: Record<RemoteHumanRole, string> = {
  owner: 'purple',
  lead: 'arcoblue',
  contributor: 'green',
  viewer: 'gray',
};

const RemoteOrgClientPanel: React.FC = () => {
  const { t } = useTranslation();
  const [pairingCode, setPairingCode] = useState('');
  const [pairingLoading, setPairingLoading] = useState(false);
  const [me, setMe] = useState<RemoteOrgMeResponse | null>(null);
  const [remoteProjects, setRemoteProjects] = useState<OrgProject[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [entries, setEntries] = useState<RemoteDirEntry[]>([]);
  const [currentDir, setCurrentDir] = useState<string>('.');
  const [selectedFile, setSelectedFile] = useState<string>('');
  const [fileContent, setFileContent] = useState<string>('');
  const [savingFile, setSavingFile] = useState(false);

  const loadRemoteWorkspace = useCallback(async () => {
    if (!getStoredRemoteOrgToken()) {
      setMe(null);
      return;
    }
    try {
      const [meData, projs] = await Promise.all([getRemoteOrgMe(), getRemoteOrgProjects()]);
      setMe(meData);
      setRemoteProjects(projs);
      if (projs.length > 0 && !selectedProjectId) {
        setSelectedProjectId(projs[0].id);
      }
    } catch {
      setMe(null);
    }
  }, [selectedProjectId]);

  useEffect(() => {
    void loadRemoteWorkspace();
  }, [loadRemoteWorkspace]);

  const loadDir = useCallback(async (projectId: string, relDir: string) => {
    if (!projectId) return;
    try {
      const list = (await remoteListDir(projectId, relDir)) as RemoteDirEntry[];
      setEntries(list);
      setCurrentDir(relDir);
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    if (me && selectedProjectId) {
      void loadDir(selectedProjectId, '.');
    }
  }, [me, selectedProjectId, loadDir]);

  const handlePair = async () => {
    if (!pairingCode.trim()) return;
    setPairingLoading(true);
    try {
      await pairWithOrgHost(pairingCode.trim());
      setPairingCode('');
      Message.success(t('team.organization.access.pairedSuccess', { defaultValue: 'Connected to Host PC!' }));
      await loadRemoteWorkspace();
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setPairingLoading(false);
    }
  };

  const handleOpenFile = async (relPath: string) => {
    if (!selectedProjectId) return;
    try {
      const res = await remoteReadFile(selectedProjectId, relPath);
      setSelectedFile(relPath);
      setFileContent(res.content);
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveFile = async () => {
    if (!selectedProjectId || !selectedFile) return;
    setSavingFile(true);
    try {
      await remoteWriteFile(selectedProjectId, selectedFile, fileContent);
      Message.success(t('team.organization.access.fileSaved', { defaultValue: 'Saved to Host PC' }));
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingFile(false);
    }
  };

  if (!me) {
    return (
      <div className='p-24px max-w-480px mx-auto bg-2 rounded-12px border border-solid border-b-base'>
        <div className='flex items-center gap-8px mb-12px'>
          <Key size={18} />
          <h3 className='m-0 text-lg font-semibold text-t-primary'>
            {t('team.organization.access.joinTitle', { defaultValue: 'Join Organization on Host PC' })}
          </h3>
        </div>
        <p className='text-sm text-t-secondary mb-16px'>
          {t('team.organization.access.joinHint', {
            defaultValue: 'Enter the pairing code generated by your Host PC admin to access your assigned projects.',
          })}
        </p>
        <div className='flex gap-8px'>
          <Input
            value={pairingCode}
            onChange={setPairingCode}
            placeholder={t('team.organization.access.codePlaceholder', { defaultValue: 'e.g. ABCD-1234' })}
            onPressEnter={() => void handlePair()}
          />
          <Button type='primary' loading={pairingLoading} onClick={() => void handlePair()}>
            {t('team.organization.access.connect', { defaultValue: 'Connect' })}
          </Button>
        </div>
      </div>
    );
  }

  const canWrite = me.grant.role !== 'viewer';

  return (
    <div className='flex flex-col gap-16px p-16px'>
      <div className='flex items-center justify-between bg-2 p-12px rounded-10px border border-solid border-b-base'>
        <div className='flex items-center gap-10px flex-wrap'>
          <Tag color={ROLE_COLORS[me.grant.role]}>{me.grant.role.toUpperCase()}</Tag>
          <span className='font-medium text-t-primary'>{me.grant.name}</span>
          <span className='text-xs text-t-secondary'>
            {t('team.organization.access.hostPlatform', {
              defaultValue: 'Host: {{platform}}',
              platform: me.hostPlatform,
            })}
          </span>
          {me.budget.limit !== null && (
            <Tag color={me.budget.allowed ? 'blue' : 'red'}>
              {me.budget.used.toLocaleString()} / {me.budget.limit.toLocaleString()} tokens
            </Tag>
          )}
        </div>
        <Button
          size='small'
          status='danger'
          onClick={() => {
            clearRemoteOrgSession();
            setMe(null);
          }}
        >
          {t('team.organization.access.disconnect', { defaultValue: 'Disconnect' })}
        </Button>
      </div>

      <div className='flex items-center gap-8px'>
        <Select
          style={{ width: 280 }}
          value={selectedProjectId}
          onChange={(val) => {
            setSelectedProjectId(String(val));
            setSelectedFile('');
          }}
          placeholder={t('team.organization.access.selectProject', { defaultValue: 'Select project' })}
        >
          {remoteProjects.map((proj) => (
            <Select.Option key={proj.id} value={proj.id}>
              {proj.name}
            </Select.Option>
          ))}
        </Select>
        <Button size='small' icon={<Refresh size={14} />} onClick={() => void loadDir(selectedProjectId, currentDir)} />
        {currentDir !== '.' && (
          <Button
            size='small'
            onClick={() => {
              const parts = currentDir.split('/').filter(Boolean);
              parts.pop();
              void loadDir(selectedProjectId, parts.length ? parts.join('/') : '.');
            }}
          >
            ..
          </Button>
        )}
      </div>

      <div className='grid grid-cols-1 md:grid-cols-3 gap-12px'>
        <div className='bg-2 p-12px rounded-10px border border-solid border-b-base max-h-420px overflow-auto'>
          {entries.length === 0 ? (
            <Empty description={t('team.organization.access.emptyFolder', { defaultValue: 'Empty folder' })} />
          ) : (
            <div className='flex flex-col gap-4px'>
              {entries.map((entry) => (
                <Button
                  key={entry.relativePath}
                  type={selectedFile === entry.relativePath ? 'primary' : 'text'}
                  size='small'
                  className='justify-start text-left'
                  icon={entry.isDirectory ? <FolderOpen size={14} /> : undefined}
                  onClick={() => {
                    if (entry.isDirectory) {
                      void loadDir(selectedProjectId, entry.relativePath);
                    } else {
                      void handleOpenFile(entry.relativePath);
                    }
                  }}
                >
                  {entry.name}
                </Button>
              ))}
            </div>
          )}
        </div>

        <div className='md:col-span-2 bg-2 p-12px rounded-10px border border-solid border-b-base flex flex-col gap-8px'>
          <div className='flex items-center justify-between'>
            <span className='text-xs font-mono text-t-secondary'>
              {selectedFile ||
                t('team.organization.access.selectFileHint', { defaultValue: 'Select a file to inspect or edit' })}
            </span>
            {selectedFile && canWrite && (
              <Button
                size='small'
                type='primary'
                icon={<Save size={14} />}
                loading={savingFile}
                onClick={() => void handleSaveFile()}
              >
                {t('team.organization.access.saveToHost', { defaultValue: 'Save to Host PC' })}
              </Button>
            )}
          </div>
          <Input.TextArea
            value={fileContent}
            onChange={setFileContent}
            readOnly={!canWrite || !selectedFile}
            autoSize={{ minRows: 14, maxRows: 22 }}
          />
        </div>
      </div>
    </div>
  );
};

export const OrgAccessView: React.FC = () => {
  const { t } = useTranslation();
  const { hierarchy, projects } = useOrgStore();
  const isRemote = isRemoteOrgClientMode();

  const [grants, setGrants] = useState<HostGrantItem[]>([]);
  const [usageList, setUsageList] = useState<DailyUsageItem[]>([]);
  const [webuiStatus, setWebuiStatus] = useState<WebuiStatusSnapshot | null>(null);
  const [pairingCodes, setPairingCodes] = useState<Record<string, { code: string; expiresAt: number }>>({});

  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState<RemoteHumanRole>('contributor');
  const [newDeptIds, setNewDeptIds] = useState<string[]>([]);
  const [newProjIds, setNewProjIds] = useState<string[]>([]);
  const [newDailyLimit, setNewDailyLimit] = useState<number | undefined>(undefined);
  const [creating, setCreating] = useState(false);

  const loadHostState = useCallback(async () => {
    if (isRemote) return;
    try {
      const [grantItems, usageItems, status] = await Promise.all([
        window.electronAPI?.orgRemoteListGrants?.() ?? Promise.resolve([]),
        window.electronAPI?.orgRemoteListDailyUsage?.() ?? Promise.resolve([]),
        ipcBridge.webui.getStatus.invoke().catch((): null => null),
      ]);
      setGrants(grantItems);
      setUsageList(usageItems);
      if (status) {
        setWebuiStatus(status);
      }
    } catch (err) {
      console.error('[OrgAccessView] Failed to load grants:', err);
    }
  }, [isRemote]);

  useEffect(() => {
    void loadHostState();
  }, [loadHostState]);

  const usageByGrant = useMemo(() => {
    const map = new Map<string, DailyUsageItem>();
    for (const u of usageList) {
      map.set(u.grantId, u);
    }
    return map;
  }, [usageList]);

  if (isRemote) {
    return <RemoteOrgClientPanel />;
  }

  const handleEnableLanHost = async () => {
    try {
      const res = await ipcBridge.webui.start.invoke({ allowRemote: true });
      setWebuiStatus({ ...res, running: true });
      await loadHostState();
      Message.success(t('team.organization.access.lanStarted', { defaultValue: 'LAN Host server started' }));
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateGrant = async () => {
    if (!newName.trim()) {
      Message.warning(t('team.organization.access.nameRequired', { defaultValue: 'Please enter a member name' }));
      return;
    }
    setCreating(true);
    try {
      const created = await window.electronAPI?.orgRemoteCreateGrant?.({
        name: newName.trim(),
        role: newRole,
        allowedDepartmentIds: newDeptIds,
        allowedProjectIds: newProjIds,
        dailyTokenLimit: newDailyLimit && newDailyLimit > 0 ? newDailyLimit : null,
      });
      if (created) {
        const pair = await window.electronAPI?.orgRemoteCreatePairingCode?.({ grantId: created.id });
        if (pair) {
          setPairingCodes((prev) => ({ ...prev, [created.id]: pair }));
        }
      }
      setNewName('');
      setNewDeptIds([]);
      setNewProjIds([]);
      setNewDailyLimit(undefined);
      await loadHostState();
      Message.success(t('team.organization.access.grantCreated', { defaultValue: 'Access grant created' }));
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };

  const handleGenerateCode = async (grantId: string) => {
    try {
      const pair = await window.electronAPI?.orgRemoteCreatePairingCode?.({ grantId });
      if (pair) {
        setPairingCodes((prev) => ({ ...prev, [grantId]: pair }));
      }
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRevoke = async (grantId: string) => {
    try {
      await window.electronAPI?.orgRemoteRevokeGrant?.({ grantId });
      await loadHostState();
      Message.success(t('team.organization.access.grantRevoked', { defaultValue: 'Access revoked' }));
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const copyText = (value: string) => {
    void navigator.clipboard.writeText(value);
    Message.success(t('team.organization.access.copied', { defaultValue: 'Copied to clipboard' }));
  };

  const joinUrl =
    webuiStatus?.networkUrl || (webuiStatus?.lanIP ? `http://${webuiStatus.lanIP}:${webuiStatus.port || 25808}` : '');

  return (
    <div className='flex flex-col gap-16px p-16px'>
      <div className='bg-2 p-16px rounded-12px border border-solid border-b-base flex items-center justify-between flex-wrap gap-12px'>
        <div className='flex flex-col gap-4px'>
          <div className='flex items-center gap-8px'>
            <Lock size={16} />
            <span className='font-semibold text-base text-t-primary'>
              {t('team.organization.access.lanServerTitle', { defaultValue: 'LAN Organization Host (Wi-Fi)' })}
            </span>
            <Tag color={webuiStatus?.running && webuiStatus?.allowRemote ? 'green' : 'orange'}>
              {webuiStatus?.running && webuiStatus?.allowRemote
                ? t('team.organization.access.statusOnline', { defaultValue: 'Online on Wi-Fi' })
                : t('team.organization.access.statusOffline', { defaultValue: 'Local Only' })}
            </Tag>
          </div>
          <span className='text-xs text-t-secondary'>
            {joinUrl
              ? t('team.organization.access.joinUrlLabel', { defaultValue: 'Laptop URL: {{url}}', url: joinUrl })
              : t('team.organization.access.enableLanHint', {
                  defaultValue:
                    'Enable LAN access so laptops on the same Wi-Fi can connect and edit assigned projects.',
                })}
          </span>
        </div>
        <div className='flex items-center gap-8px'>
          {joinUrl && (
            <Button size='small' icon={<Copy size={14} />} onClick={() => copyText(joinUrl)}>
              {t('team.organization.access.copyUrl', { defaultValue: 'Copy URL' })}
            </Button>
          )}
          {(!webuiStatus?.running || !webuiStatus?.allowRemote) && (
            <Button size='small' type='primary' onClick={() => void handleEnableLanHost()}>
              {t('team.organization.access.enableLan', { defaultValue: 'Enable Wi-Fi Host' })}
            </Button>
          )}
        </div>
      </div>

      <Alert
        type='info'
        content={t('team.organization.access.llmKeyNote', {
          defaultValue:
            'All AI model API keys stay on this Host PC. Connected laptops only see and modify files inside their granted department or project.',
        })}
      />

      <div className='bg-2 p-16px rounded-12px border border-solid border-b-base flex flex-col gap-12px'>
        <div className='font-semibold text-base text-t-primary'>
          {t('team.organization.access.addMemberTitle', { defaultValue: 'Grant Team Member Access' })}
        </div>
        <div className='grid grid-cols-1 md:grid-cols-5 gap-8px'>
          <Input
            value={newName}
            onChange={setNewName}
            placeholder={t('team.organization.access.memberNamePlaceholder', {
              defaultValue: 'Person name (e.g. Alex)',
            })}
          />
          <Select value={newRole} onChange={(val) => setNewRole(val as RemoteHumanRole)}>
            <Select.Option value='viewer'>Viewer (Read Only)</Select.Option>
            <Select.Option value='contributor'>Contributor (Read & Write)</Select.Option>
            <Select.Option value='lead'>Lead (Write + Shell)</Select.Option>
          </Select>
          <Select
            mode='multiple'
            allowClear
            value={newDeptIds}
            onChange={(vals) => setNewDeptIds(vals as string[])}
            placeholder={t('team.organization.access.departmentsPlaceholder', { defaultValue: 'Departments' })}
          >
            {hierarchy.departments.map((dept) => (
              <Select.Option key={dept.id} value={dept.id}>
                {dept.name}
              </Select.Option>
            ))}
          </Select>
          <Select
            mode='multiple'
            allowClear
            value={newProjIds}
            onChange={(vals) => setNewProjIds(vals as string[])}
            placeholder={t('team.organization.access.projectsPlaceholder', { defaultValue: 'Specific Projects' })}
          >
            {projects.map((proj) => (
              <Select.Option key={proj.id} value={proj.id}>
                {proj.name}
              </Select.Option>
            ))}
          </Select>
          <InputNumber
            min={1000}
            step={10000}
            value={newDailyLimit}
            onChange={(val) => setNewDailyLimit(typeof val === 'number' ? val : undefined)}
            placeholder={t('team.organization.access.dailyLimitPlaceholder', {
              defaultValue: 'Daily token cap (optional)',
            })}
          />
        </div>
        <div className='flex justify-end'>
          <Button
            type='primary'
            size='small'
            icon={<Plus size={14} />}
            loading={creating}
            onClick={() => void handleCreateGrant()}
          >
            {t('team.organization.access.createGrant', { defaultValue: 'Create Access & Pairing Code' })}
          </Button>
        </div>
      </div>

      {grants.length === 0 ? (
        <Empty
          description={t('team.organization.access.noGrants', {
            defaultValue: 'No remote team members configured yet',
          })}
        />
      ) : (
        <div
          className='grid gap-12px'
          style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(420px, 100%), 1fr))' }}
        >
          {grants.map((g) => {
            const usage = usageByGrant.get(g.id);
            const pair = pairingCodes[g.id];
            const isRevoked = Boolean(g.revokedAt);
            return (
              <div
                key={g.id}
                className='bg-2 p-12px rounded-10px border border-solid border-b-base flex items-center justify-between flex-wrap gap-12px'
              >
                <div className='flex flex-col gap-4px'>
                  <div className='flex items-center gap-8px flex-wrap'>
                    <span className='font-medium text-t-primary'>{g.name}</span>
                    <Tag color={ROLE_COLORS[g.role]}>{g.role}</Tag>
                    {isRevoked && <Tag color='red'>Revoked</Tag>}
                    {g.dailyTokenLimit && (
                      <Tag color='blue'>
                        {(usage?.tokensUsed ?? 0).toLocaleString()} / {g.dailyTokenLimit.toLocaleString()} tokens today
                      </Tag>
                    )}
                  </div>
                  <div className='text-xs text-t-secondary'>
                    {t('team.organization.access.scopeSummary', {
                      defaultValue: 'Departments: {{depts}} · Projects: {{projs}}',
                      depts: g.allowedDepartmentIds.length,
                      projs: g.allowedProjectIds.length,
                    })}
                  </div>
                  {pair && !isRevoked && (
                    <div className='flex items-center gap-8px mt-4px'>
                      <Tag color='gold'>Pairing Code: {pair.code}</Tag>
                      <Button size='mini' icon={<Copy size={12} />} onClick={() => copyText(pair.code)}>
                        {t('team.organization.access.copyCode', { defaultValue: 'Copy Code' })}
                      </Button>
                    </div>
                  )}
                </div>
                {!isRevoked && (
                  <div className='flex items-center gap-8px'>
                    <Button size='small' icon={<Key size={14} />} onClick={() => void handleGenerateCode(g.id)}>
                      {t('team.organization.access.newCode', { defaultValue: 'New Pairing Code' })}
                    </Button>
                    <Button
                      size='small'
                      status='danger'
                      icon={<Delete size={14} />}
                      onClick={() => void handleRevoke(g.id)}
                    >
                      {t('team.organization.access.revoke', { defaultValue: 'Revoke' })}
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
