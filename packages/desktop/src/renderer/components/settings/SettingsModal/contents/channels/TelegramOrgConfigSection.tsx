/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { org } from '@/common/adapter/ipcBridge';
import type { OrgTelegramConfigSnapshot, OrgTelegramTarget } from '@/common/types/orgTelegram';
import type { OrgStorageBundle } from '@/types/organization';
import { formatDateTime } from '@/renderer/services/i18n/format';
import { Alert, Button, Dropdown, Empty, Input, Menu, Message, Switch, Tag, Tooltip } from '@arco-design/web-react';
import { CheckOne, CloseOne, Copy, Delete, Down, Refresh } from '@icon-park/react';
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

const DEFAULT_CEO_TARGET: OrgTelegramTarget = { kind: 'ceo', name: 'Root CEO' };

interface TelegramOrgConfigSectionProps {
  orgConfig: OrgTelegramConfigSnapshot | null;
  onConfigChange: (next: OrgTelegramConfigSnapshot | null) => void;
}

const TelegramOrgConfigSection: React.FC<TelegramOrgConfigSectionProps> = ({ orgConfig, onConfigChange }) => {
  const { t, i18n } = useTranslation();
  const [token, setToken] = useState('');
  const [testing, setTesting] = useState(false);
  const [targets, setTargets] = useState<OrgTelegramTarget[]>([DEFAULT_CEO_TARGET]);

  const loadTargets = useCallback(async () => {
    try {
      const bundle = (await org.getFullBundle()) as OrgStorageBundle | null;
      const next: OrgTelegramTarget[] = [DEFAULT_CEO_TARGET];
      if (bundle) {
        for (const dept of bundle.hierarchy?.departments ?? []) {
          next.push({ kind: 'department', id: dept.id, name: `Dept: ${dept.name}`, departmentId: dept.id });
        }
        for (const member of bundle.members ?? []) {
          next.push({
            kind: 'member',
            id: member.id,
            name: `${member.name} (${member.role})`,
            departmentId: member.departmentId,
            teamId: member.assignedTeamIds?.[0],
          });
        }
      }
      setTargets(next);
    } catch {
      setTargets([DEFAULT_CEO_TARGET]);
    }
  }, []);

  const refreshConfig = useCallback(async () => {
    const next = await org.telegram.getConfig();
    if (next) onConfigChange(next);
  }, [onConfigChange]);

  useEffect(() => {
    void loadTargets();
    void refreshConfig();
  }, [loadTargets, refreshConfig]);

  const handleTestAndEnable = async () => {
    const trimmed = token.trim();
    if (!trimmed && !orgConfig?.hasToken) {
      Message.warning(t('settings.assistant.tokenRequired', 'Please enter a bot token'));
      return;
    }

    setTesting(true);
    try {
      if (trimmed) {
        const test = await org.telegram.testToken(trimmed);
        if (!test.success) {
          Message.error(test.error || t('settings.assistant.connectionFailed', 'Connection failed'));
          return;
        }
        Message.success(
          t('settings.assistant.connectionSuccess', {
            defaultValue: 'Connected! Bot: @{{username}}',
            username: ('botUsername' in test ? test.botUsername : undefined) || 'unknown',
          })
        );
      }

      const next = await org.telegram.saveConfig({
        ...(trimmed ? { botToken: trimmed } : {}),
        enabled: true,
      });
      if (next) {
        onConfigChange(next);
        setToken('');
        Message.success(t('settings.assistant.orgTelegramEnabled', 'Telegram Organization Mode enabled'));
      }
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  };

  const handleToggleEnabled = async (enabled: boolean) => {
    try {
      const next = await org.telegram.saveConfig({ enabled });
      if (next) onConfigChange(next);
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleToggleAutoRun = async (autoRunTasks: boolean) => {
    try {
      const next = await org.telegram.saveConfig({ autoRunTasks });
      if (next) onConfigChange(next);
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSelectDefaultTarget = async (target: OrgTelegramTarget) => {
    try {
      const next = await org.telegram.saveConfig({ defaultTarget: target });
      if (next) {
        onConfigChange(next);
        Message.success(t('settings.assistant.orgTargetUpdated', 'Default target updated'));
      }
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleApprovePairing = async (code: string) => {
    try {
      const next = await org.telegram.approvePairing(code);
      if (next) onConfigChange(next);
      Message.success(t('settings.assistant.pairingApproved', 'Pairing approved'));
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRejectPairing = async (code: string) => {
    try {
      const next = await org.telegram.rejectPairing(code);
      if (next) onConfigChange(next);
      Message.info(t('settings.assistant.pairingRejected', 'Pairing rejected'));
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRevokeUser = async (chatId: string) => {
    try {
      const next = await org.telegram.revokeUser(chatId);
      if (next) onConfigChange(next);
      Message.success(t('settings.assistant.userRevoked', 'User access revoked'));
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const pendingPairings = orgConfig?.pendingPairings ?? [];
  const authorizedUsers = orgConfig?.authorizedUsers ?? [];

  return (
    <div className='flex flex-col gap-20px'>
      {orgConfig?.lastError && <Alert type='error' content={orgConfig.lastError} />}

      {/* Bot Token */}
      <div className='flex items-center justify-between gap-24px py-8px'>
        <div className='flex-1'>
          <div className='flex items-center gap-8px'>
            <span className='text-14px text-t-primary'>{t('settings.assistant.botToken', 'Bot Token')}</span>
            {orgConfig?.botUsername && (
              <Tag color={orgConfig.connected ? 'green' : 'gray'} size='small'>
                @{orgConfig.botUsername}
              </Tag>
            )}
          </div>
          <div className='text-12px text-t-tertiary mt-2px'>
            {t(
              'settings.assistant.botTokenDesc',
              'Open Telegram, find @BotFather and send /newbot to get your Bot Token.'
            )}
          </div>
        </div>
        <div className='flex items-center gap-8px'>
          <Input.Password
            value={token}
            onChange={setToken}
            placeholder={orgConfig?.hasToken ? '••••••••••••••••' : '123456:ABC-DEF...'}
            style={{ width: 240 }}
            visibilityToggle
          />
          <Button type='outline' loading={testing} onClick={handleTestAndEnable}>
            {orgConfig?.hasToken
              ? t('settings.assistant.testAndSave', 'Test & Save')
              : t('settings.assistant.testConnection', 'Test')}
          </Button>
        </div>
      </div>

      {/* Enable Organization Mode Bot */}
      {orgConfig?.hasToken && (
        <div className='flex items-center justify-between gap-24px py-8px'>
          <div className='flex-1'>
            <div className='text-14px text-t-primary'>{t('settings.assistant.enableBot', 'Enable Bot')}</div>
            <div className='text-12px text-t-tertiary mt-2px'>
              {t(
                'settings.assistant.orgEnableDesc',
                'Listen on Telegram for CEO chat, member switching, and task assignments'
              )}
            </div>
          </div>
          <Switch checked={Boolean(orgConfig?.enabled)} onChange={handleToggleEnabled} />
        </div>
      )}

      {/* Default Target */}
      <div className='flex items-center justify-between gap-24px py-8px'>
        <div className='flex-1'>
          <div className='text-14px text-t-primary'>{t('settings.assistant.orgDefaultTarget', 'Default Target')}</div>
          <div className='text-12px text-t-tertiary mt-2px'>
            {t(
              'settings.assistant.orgDefaultTargetDesc',
              'Who receives messages and tasks by default (users can also switch in Telegram with /ceo or /who)'
            )}
          </div>
        </div>
        <Dropdown
          trigger='click'
          position='br'
          droplist={
            <Menu>
              {targets.map((target) => (
                <Menu.Item
                  key={`${target.kind}:${target.id ?? 'ceo'}`}
                  onClick={() => void handleSelectDefaultTarget(target)}
                >
                  {target.name}
                </Menu.Item>
              ))}
            </Menu>
          }
        >
          <Button type='secondary' className='min-w-160px flex items-center justify-between gap-8px'>
            <span className='truncate'>{orgConfig?.defaultTarget?.name || 'Root CEO'}</span>
            <Down theme='outline' size={14} />
          </Button>
        </Dropdown>
      </div>

      {/* Auto-run tasks */}
      <div className='flex items-center justify-between gap-24px py-8px'>
        <div className='flex-1'>
          <div className='text-14px text-t-primary'>
            {t('settings.assistant.orgAutoRunTasks', 'Auto-run assigned tasks')}
          </div>
          <div className='text-12px text-t-tertiary mt-2px'>
            {t(
              'settings.assistant.orgAutoRunTasksDesc',
              'Immediately ask the assigned agent (e.g. Root CEO) to start executing tasks created with /task'
            )}
          </div>
        </div>
        <Switch checked={Boolean(orgConfig?.autoRunTasks)} onChange={handleToggleAutoRun} />
      </div>

      {/* Commands Guide */}
      <div className='bg-fill-1 rd-12px p-16px border border-border-2'>
        <div className='text-14px font-500 text-t-primary mb-8px'>
          {t('settings.assistant.orgCommandsTitle', 'Telegram Organization Commands')}
        </div>
        <div className='text-12px text-t-secondary space-y-4px'>
          <div>
            <code className='bg-fill-2 px-6px py-2px rd-4px'>/menu</code> —{' '}
            {t(
              'settings.assistant.orgCmdMenu',
              'Open interactive buttons (Chat with Root CEO, Switch Target, Assign Task)'
            )}
          </div>
          <div>
            <code className='bg-fill-2 px-6px py-2px rd-4px'>/ceo</code> —{' '}
            {t('settings.assistant.orgCmdCeo', 'Switch active chat to Root CEO')}
          </div>
          <div>
            <code className='bg-fill-2 px-6px py-2px rd-4px'>/who</code> —{' '}
            {t('settings.assistant.orgCmdWho', 'Pick any Department or Member to talk to')}
          </div>
          <div>
            <code className='bg-fill-2 px-6px py-2px rd-4px'>/task &lt;title&gt;</code> —{' '}
            {t('settings.assistant.orgCmdTask', 'Assign a task (supports @ceo or @MemberName prefix)')}
          </div>
          <div>
            <code className='bg-fill-2 px-6px py-2px rd-4px'>/tasks</code> &{' '}
            <code className='bg-fill-2 px-6px py-2px rd-4px'>/status</code> —{' '}
            {t('settings.assistant.orgCmdStatus', 'View/complete tasks and inspect organization status')}
          </div>
        </div>
      </div>

      {/* Pending Pairings */}
      {orgConfig?.enabled && (
        <div className='bg-fill-1 rd-12px p-16px'>
          <div className='flex items-center justify-between mb-12px'>
            <h3 className='text-14px font-500 text-t-primary m-0'>
              {t('settings.assistant.pendingPairings', 'Pending Pairing Requests')}
            </h3>
            <Button size='mini' type='text' icon={<Refresh size={14} />} onClick={refreshConfig}>
              {t('common.refresh', 'Refresh')}
            </Button>
          </div>

          {pendingPairings.length === 0 ? (
            <Empty
              description={t(
                'settings.assistant.orgNoPendingPairings',
                'Send /start to your bot in Telegram to pair your account'
              )}
            />
          ) : (
            <div className='flex flex-col gap-12px'>
              {pendingPairings.map((pairing) => (
                <div key={pairing.code} className='flex items-center justify-between bg-fill-2 rd-8px p-12px'>
                  <div className='flex-1'>
                    <div className='flex items-center gap-8px'>
                      <span className='text-14px font-500 text-t-primary'>{pairing.displayName}</span>
                      <Tooltip content={t('settings.assistant.copyCode', 'Copy pairing code')}>
                        <Button
                          type='text'
                          size='mini'
                          icon={<Copy size={14} />}
                          onClick={() => {
                            void navigator.clipboard.writeText(pairing.code);
                            Message.success(t('common.copySuccess', 'Copied'));
                          }}
                        />
                      </Tooltip>
                    </div>
                    <div className='text-12px text-t-tertiary mt-4px'>
                      {t('settings.assistant.pairingCode', 'Code')}:{' '}
                      <code className='bg-fill-3 px-4px rd-2px'>{pairing.code}</code>
                    </div>
                  </div>
                  <div className='flex items-center gap-8px'>
                    <Button
                      type='primary'
                      size='small'
                      icon={<CheckOne size={14} />}
                      onClick={() => void handleApprovePairing(pairing.code)}
                    >
                      {t('settings.assistant.approve', 'Approve')}
                    </Button>
                    <Button
                      type='secondary'
                      size='small'
                      status='danger'
                      icon={<CloseOne size={14} />}
                      onClick={() => void handleRejectPairing(pairing.code)}
                    >
                      {t('settings.assistant.reject', 'Reject')}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Authorized Users */}
      {authorizedUsers.length > 0 && (
        <div className='bg-fill-1 rd-12px p-16px'>
          <div className='flex items-center justify-between mb-12px'>
            <h3 className='text-14px font-500 text-t-primary m-0'>
              {t('settings.assistant.authorizedUsers', 'Authorized Users')}
            </h3>
            <Button size='mini' type='text' icon={<Refresh size={14} />} onClick={refreshConfig}>
              {t('common.refresh', 'Refresh')}
            </Button>
          </div>
          <div className='flex flex-col gap-12px'>
            {authorizedUsers.map((user) => (
              <div key={user.chatId} className='flex items-center justify-between bg-fill-2 rd-8px p-12px'>
                <div className='flex-1'>
                  <div className='flex items-center gap-8px'>
                    <span className='text-14px font-500 text-t-primary'>{user.displayName}</span>
                    <Tag size='small' color='arcoblue'>
                      {user.activeTarget?.name || orgConfig?.defaultTarget?.name || 'Root CEO'}
                    </Tag>
                  </div>
                  <div className='text-12px text-t-tertiary mt-4px'>
                    {t('settings.assistant.authorizedAt', 'Authorized')}:{' '}
                    {formatDateTime(user.authorizedAt, i18n.language)}
                  </div>
                </div>
                <Tooltip content={t('settings.assistant.revokeAccess', 'Revoke access')}>
                  <Button
                    type='text'
                    status='danger'
                    size='small'
                    icon={<Delete size={16} />}
                    onClick={() => void handleRevokeUser(user.chatId)}
                  />
                </Tooltip>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default TelegramOrgConfigSection;
