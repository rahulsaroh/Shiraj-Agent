/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button, Checkbox, Input, Modal, Popconfirm, Tag, Tooltip } from '@arco-design/web-react';
import { AddOne, Delete, Edit, Mute, Refresh, SettingConfig, Shield, VolumeNotice } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { SocialAccount, SocialProvider } from '@/common/socialBrowser';

export type AccountSidebarProps = {
  accounts: SocialAccount[];
  activeAccountId: string | null;
  onSelect: (accountId: string) => void;
  onOpenAdd: () => void;
  onRename: (accountId: string, label: string) => Promise<void>;
  onToggleMute: (accountId: string, muted: boolean) => Promise<void>;
  onReload: (accountId: string) => Promise<void>;
  onRemove: (accountId: string, clearSessionData: boolean) => Promise<void>;
  onOpenSendPolicy: (account: SocialAccount) => void;
};

function providerBadgeColor(provider: SocialProvider): string {
  switch (provider) {
    case 'whatsapp':
      return 'green';
    case 'instagram':
      return 'magenta';
    case 'facebook':
      return 'arcoblue';
    case 'messenger':
      return 'blue';
  }
}

export const AccountSidebar: React.FC<AccountSidebarProps> = ({
  accounts,
  activeAccountId,
  onSelect,
  onOpenAdd,
  onRename,
  onToggleMute,
  onReload,
  onRemove,
  onOpenSendPolicy,
}) => {
  const { t } = useTranslation();
  const [renamingAccount, setRenamingAccount] = useState<SocialAccount | null>(null);
  const [renameValue, setRenameValue] = useState<string>('');
  const [clearSessionByAccount, setClearSessionByAccount] = useState<Record<string, boolean>>({});

  const resetClearSessionFor = (accountId: string): void => {
    setClearSessionByAccount((prev) => {
      if (!(accountId in prev)) return prev;
      const next = { ...prev };
      delete next[accountId];
      return next;
    });
  };

  const modeBadge = (account: SocialAccount): { label: string; color: string } => {
    if (account.sendKillSwitch) {
      return { label: t('socialBrowser.killSwitchActive', { defaultValue: 'Sending Paused' }), color: 'red' };
    }
    if (account.sendMode === 'approved_and_auto_stock') {
      return { label: t('socialBrowser.modeAutoStock', { defaultValue: 'Auto Stock' }), color: 'orangered' };
    }
    if (account.sendMode === 'approved_send') {
      return { label: t('socialBrowser.modeApprovedSend', { defaultValue: 'Approved Send' }), color: 'gold' };
    }
    return { label: t('socialBrowser.modePrefillOnly', { defaultValue: 'Safe Prefill' }), color: 'gray' };
  };

  return (
    <div
      className='w-260px shrink-0 border-r border-b-light bg-2 flex flex-col h-full overflow-hidden'
      data-testid='social-account-sidebar'
    >
      <div className='p-12px border-b border-b-light flex items-center justify-between gap-8px'>
        <span className='text-13px font-600 text-t-primary'>
          {t('socialBrowser.title', { defaultValue: 'Social Browser' })}
        </span>
        <Button
          type='primary'
          size='mini'
          icon={<AddOne size={14} />}
          onClick={onOpenAdd}
          data-testid='social-add-account-btn'
        >
          {t('socialBrowser.addAccount', { defaultValue: 'Add Account' })}
        </Button>
      </div>

      <div className='flex-1 overflow-y-auto p-8px flex flex-col gap-6px'>
        {accounts.length === 0 ? (
          <div className='p-12px text-12px text-t-secondary rounded-8px bg-fill-1 border border-b-light'>
            <div className='font-600 text-t-primary mb-4px'>
              {t('socialBrowser.noAccountsTitle', { defaultValue: 'No social accounts connected yet' })}
            </div>
            <div>
              {t('socialBrowser.noAccountsDesc', {
                defaultValue:
                  'Add WhatsApp Web, Instagram, Facebook, or Messenger accounts. Each account runs in its own persistent session partition.',
              })}
            </div>
          </div>
        ) : (
          accounts.map((account) => {
            const isActive = account.id === activeAccountId;
            const badge = modeBadge(account);
            return (
              <div
                key={account.id}
                className={`p-10px rounded-8px border transition-colors ${
                  isActive ? 'bg-fill-2 border-primary-6' : 'bg-1 border-b-light hover:bg-fill-1'
                }`}
                data-testid={`social-account-item-${account.id}`}
              >
                <div className='flex items-start justify-between gap-6px'>
                  <Button
                    type='text'
                    size='mini'
                    className='!p-0 !h-auto text-left flex-1 min-w-0'
                    onClick={() => onSelect(account.id)}
                  >
                    <div className='flex flex-col items-start gap-4px min-w-0'>
                      <span className='text-13px font-600 text-t-primary truncate max-w-160px'>{account.label}</span>
                      <div className='flex flex-wrap items-center gap-4px'>
                        <Tag size='small' color={providerBadgeColor(account.provider)}>
                          {account.provider}
                        </Tag>
                        <Tag size='small' color={badge.color}>
                          {badge.label}
                        </Tag>
                        {account.muted && (
                          <Tag size='small' color='gray'>
                            {t('socialBrowser.mutedTag', { defaultValue: 'Muted' })}
                          </Tag>
                        )}
                        {account.unreadCount > 0 && (
                          <Tag size='small' color='red'>
                            {t('socialBrowser.unreadTag', {
                              count: account.unreadCount,
                              defaultValue: `${account.unreadCount} unread`,
                            })}
                          </Tag>
                        )}
                      </div>
                    </div>
                  </Button>
                </div>

                <div className='mt-8px pt-6px border-t border-b-light flex items-center justify-end gap-4px'>
                  <Tooltip content={t('socialBrowser.sendPolicyButton', { defaultValue: 'Send Policy' })}>
                    <Button
                      size='mini'
                      type='text'
                      icon={account.sendKillSwitch ? <Shield size={13} /> : <SettingConfig size={13} />}
                      status={account.sendKillSwitch ? 'danger' : 'default'}
                      aria-label={t('socialBrowser.sendPolicyButton', { defaultValue: 'Send Policy' })}
                      onClick={() => onOpenSendPolicy(account)}
                      data-testid={`social-policy-btn-${account.id}`}
                    />
                  </Tooltip>

                  <Tooltip
                    content={
                      account.muted
                        ? t('socialBrowser.unmuteAccount', { defaultValue: 'Unmute capture' })
                        : t('socialBrowser.muteAccount', { defaultValue: 'Mute capture' })
                    }
                  >
                    <Button
                      size='mini'
                      type='text'
                      icon={account.muted ? <Mute size={13} /> : <VolumeNotice size={13} />}
                      aria-label={
                        account.muted
                          ? t('socialBrowser.unmuteAccount', { defaultValue: 'Unmute capture' })
                          : t('socialBrowser.muteAccount', { defaultValue: 'Mute capture' })
                      }
                      onClick={() => void onToggleMute(account.id, !account.muted)}
                      data-testid={`social-mute-btn-${account.id}`}
                    />
                  </Tooltip>

                  <Tooltip content={t('socialBrowser.reload', { defaultValue: 'Reload' })}>
                    <Button
                      size='mini'
                      type='text'
                      icon={<Refresh size={13} />}
                      aria-label={t('socialBrowser.reload', { defaultValue: 'Reload' })}
                      onClick={() => void onReload(account.id)}
                    />
                  </Tooltip>

                  <Tooltip content={t('socialBrowser.renameAccount', { defaultValue: 'Rename' })}>
                    <Button
                      size='mini'
                      type='text'
                      icon={<Edit size={13} />}
                      aria-label={t('socialBrowser.renameAccount', { defaultValue: 'Rename' })}
                      onClick={() => {
                        setRenamingAccount(account);
                        setRenameValue(account.label);
                      }}
                    />
                  </Tooltip>

                  <Popconfirm
                    title={t('socialBrowser.removeAccountConfirm', { defaultValue: 'Remove this account tab?' })}
                    content={
                      <Checkbox
                        checked={Boolean(clearSessionByAccount[account.id])}
                        onChange={(c) =>
                          setClearSessionByAccount((prev) => ({
                            ...prev,
                            [account.id]: Boolean(c),
                          }))
                        }
                        data-testid={`social-clear-session-checkbox-${account.id}`}
                      >
                        <span className='text-12px'>
                          {t('socialBrowser.clearSessionData', { defaultValue: 'Also clear saved login session' })}
                        </span>
                      </Checkbox>
                    }
                    onVisibleChange={(visible) => {
                      if (!visible) resetClearSessionFor(account.id);
                    }}
                    onOk={() => {
                      const clearSession = Boolean(clearSessionByAccount[account.id]);
                      resetClearSessionFor(account.id);
                      void onRemove(account.id, clearSession);
                    }}
                  >
                    <Button
                      size='mini'
                      type='text'
                      status='danger'
                      icon={<Delete size={13} />}
                      aria-label={t('socialBrowser.removeAccount', { defaultValue: 'Remove' })}
                      data-testid={`social-remove-btn-${account.id}`}
                    />
                  </Popconfirm>
                </div>
              </div>
            );
          })
        )}
      </div>

      <Modal
        visible={Boolean(renamingAccount)}
        title={t('socialBrowser.renameAccountTitle', { defaultValue: 'Rename Account' })}
        okText={t('socialBrowser.save', { defaultValue: 'Save' })}
        cancelText={t('socialBrowser.cancel', { defaultValue: 'Cancel' })}
        onCancel={() => setRenamingAccount(null)}
        onOk={async () => {
          if (renamingAccount && renameValue.trim()) {
            await onRename(renamingAccount.id, renameValue.trim());
          }
          setRenamingAccount(null);
        }}
        unmountOnExit
      >
        <Input value={renameValue} onChange={setRenameValue} maxLength={80} />
      </Modal>
    </div>
  );
};
