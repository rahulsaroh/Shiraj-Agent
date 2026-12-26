/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Empty,
  Message,
  Popconfirm,
  Radio,
  Skeleton,
  Switch,
  Tag,
  Tooltip,
} from '@arco-design/web-react';
import {
  AddOne,
  Browser,
  Communication,
  Delete,
  Heart,
  Key,
  LinkCloud,
  Lock,
  Mail,
  Refresh,
  SunOne,
  Time,
} from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { ecosystem as ecosystemIpc } from '@/common/adapter/ipcBridge';
import type { ConnectedAccountStatus, EcoConnectedAccount, PersonalAccountProvider } from '@/common/triage/types';
import { OPEN_ONBOARDING_EVENT } from '@/renderer/components/onboarding';
import { globalNavigate } from '@/renderer/utils/navigation';
import { AddConnectedAccountModal, type AddAccountProviderChoice } from './AddConnectedAccountModal';

type AccountFilterTab = 'all' | 'mail' | 'social' | 'health' | 'mirror';

export type ConnectedAccountsHubProps = {
  compact?: boolean;
  onOpenSocialBrowser?: () => void;
  onOpenQrPairing?: () => void;
};

function providerDisplayLabel(provider: PersonalAccountProvider): string {
  switch (provider) {
    case 'gmail':
      return 'Gmail';
    case 'outlook':
      return 'Outlook';
    case 'imap':
      return 'IMAP';
    case 'instagram_business':
      return 'Instagram Business';
    case 'instagram_creator':
      return 'Instagram Creator';
    case 'facebook_page':
      return 'Facebook Page';
    case 'whatsapp_web':
      return 'WhatsApp Web';
    case 'instagram_web':
      return 'Instagram Web';
    case 'facebook_web':
      return 'Facebook Web';
    case 'messenger_web':
      return 'Messenger Web';
    case 'whatsapp_companion':
      return 'WhatsApp Companion';
    case 'whatsapp_mcp':
      return 'WhatsApp MCP';
    case 'facebook_mirror':
      return 'Facebook Mail Mirror';
    case 'instagram_mirror':
      return 'Instagram Mail Mirror';
    case 'health_connect':
      return 'Health Connect';
    case 'fitbit':
      return 'Fitbit';
    case 'oura':
      return 'Oura';
    case 'google_sheets':
      return 'Google Sheets';
  }
}

function providerIcon(account: EcoConnectedAccount): React.ReactNode {
  if (account.ingestionMode === 'web_notification_mirror') {
    return <Browser size={16} className='text-primary' />;
  }
  if (account.domain === 'mail') {
    return <Mail size={16} className='text-primary' />;
  }
  if (account.domain === 'health') {
    return <Heart size={16} className='text-success' />;
  }
  if (account.domain === 'messaging') {
    return <Communication size={16} className='text-primary' />;
  }
  return <LinkCloud size={16} className='text-primary' />;
}

function statusTagColor(status: ConnectedAccountStatus): string {
  switch (status) {
    case 'live':
      return 'green';
    case 'cached_stale':
    case 'rate_limited':
      return 'orangered';
    case 'auth_required':
    case 'degraded':
      return 'red';
    case 'offline':
    case 'unconnected':
    default:
      return 'gray';
  }
}

function formatSyncTimestamp(ts: number | null, neverLabel: string): string {
  if (!ts || !Number.isFinite(ts)) return neverLabel;
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return neverLabel;
  }
}

function isPushOrMirrorMode(account: EcoConnectedAccount): boolean {
  return (
    account.ingestionMode === 'web_notification_mirror' ||
    account.ingestionMode === 'companion_push' ||
    account.ingestionMode === 'mail_mirror'
  );
}

export const ConnectedAccountsHub: React.FC<ConnectedAccountsHubProps> = ({
  compact = false,
  onOpenSocialBrowser,
  onOpenQrPairing,
}) => {
  const { t } = useTranslation();
  const [messageApi, messageContextHolder] = Message.useMessage();
  const [accounts, setAccounts] = useState<EcoConnectedAccount[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [filterTab, setFilterTab] = useState<AccountFilterTab>('all');
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [reauthingId, setReauthingId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [modalVisible, setModalVisible] = useState<boolean>(false);
  const [modalInitialProvider, setModalInitialProvider] = useState<AddAccountProviderChoice>('gmail');
  const [reauthAccount, setReauthAccount] = useState<EcoConnectedAccount | null>(null);

  const loadAccounts = useCallback(async () => {
    setLoading(true);
    setErrorBanner(null);
    try {
      const res = await ecosystemIpc.listConnectedAccounts();
      if (res.success) {
        setAccounts(Array.isArray(res.data) ? res.data : []);
      } else {
        setErrorBanner('error' in res ? res.error : t('ecosystem.connectors.accounts.loadFailed'));
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : t('ecosystem.connectors.accounts.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadAccounts();
  }, [loadAccounts]);

  const navigateSocialBrowser = useCallback(() => {
    if (onOpenSocialBrowser) {
      onOpenSocialBrowser();
    } else {
      globalNavigate('/social-browser');
      if (typeof window !== 'undefined' && !window.location.hash.includes('/social-browser')) {
        window.location.hash = '#/social-browser';
      }
    }
  }, [onOpenSocialBrowser]);

  const openAddModal = (initialProvider: AddAccountProviderChoice, targetForReauth?: EcoConnectedAccount | null) => {
    setModalInitialProvider(initialProvider);
    setReauthAccount(targetForReauth ?? null);
    setModalVisible(true);
  };

  const handleToggleEnabled = async (account: EcoConnectedAccount, nextEnabled: boolean): Promise<void> => {
    setTogglingId(account.id);
    setErrorBanner(null);
    try {
      const res = await ecosystemIpc.setConnectedAccountEnabled(account.id, nextEnabled);
      if (res.success && res.data) {
        setAccounts((prev) => prev.map((a) => (a.id === account.id ? res.data! : a)));
        messageApi.success?.(
          nextEnabled
            ? t('ecosystem.connectors.accounts.enabledToast', { defaultValue: 'Account enabled.' })
            : t('ecosystem.connectors.accounts.disabledToast', { defaultValue: 'Account paused.' })
        );
      } else {
        setErrorBanner('error' in res ? res.error : t('ecosystem.connectors.accounts.updateFailed'));
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : t('ecosystem.connectors.accounts.updateFailed'));
    } finally {
      setTogglingId(null);
    }
  };

  const handleSyncNow = async (account: EcoConnectedAccount): Promise<void> => {
    setSyncingId(account.id);
    setErrorBanner(null);
    try {
      const res = await ecosystemIpc.syncConnectedAccount(account.id);
      if (res.success) {
        messageApi.success?.(
          t('ecosystem.connectors.accounts.syncedToast', {
            defaultValue: 'Synced {{account}}: {{count}} new item(s).',
            account: account.displayName,
            count: res.data.ingestedCount,
          })
        );
        await loadAccounts();
      } else {
        setErrorBanner('error' in res ? res.error : t('ecosystem.connectors.accounts.syncFailed'));
        await loadAccounts();
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : t('ecosystem.connectors.accounts.syncFailed'));
    } finally {
      setSyncingId(null);
    }
  };

  const handleRemoveAccount = async (account: EcoConnectedAccount): Promise<void> => {
    setRemovingId(account.id);
    setErrorBanner(null);
    try {
      const res = await ecosystemIpc.removeConnectedAccount(account.id);
      if (res.success && res.data.removed) {
        setAccounts((prev) => prev.filter((a) => a.id !== account.id));
        messageApi.info?.(
          t('ecosystem.connectors.accounts.removedToast', {
            defaultValue: 'Removed {{account}}.',
            account: account.displayName,
          })
        );
      } else {
        setErrorBanner('error' in res ? res.error : t('ecosystem.connectors.accounts.removeFailed'));
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : t('ecosystem.connectors.accounts.removeFailed'));
    } finally {
      setRemovingId(null);
    }
  };

  const handleReauth = async (account: EcoConnectedAccount): Promise<void> => {
    if (account.ingestionMode === 'web_notification_mirror') {
      navigateSocialBrowser();
      return;
    }

    if (account.provider === 'gmail') {
      setReauthingId(account.id);
      setErrorBanner(null);
      try {
        const res = await ecosystemIpc.connectGoogleWorkspace({
          services: ['gmail'],
        });
        if (res.success) {
          messageApi.success?.(
            t('ecosystem.connectors.accounts.reauthSuccessToast', {
              defaultValue: 'Re-authenticated {{account}}.',
              account: account.displayName,
            })
          );
          await loadAccounts();
        } else {
          setErrorBanner('error' in res ? res.error : t('ecosystem.connectors.accounts.connectFailed'));
        }
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : t('ecosystem.connectors.accounts.connectFailed'));
      } finally {
        setReauthingId(null);
      }
      return;
    }

    if (account.provider === 'outlook') {
      setReauthingId(account.id);
      setErrorBanner(null);
      try {
        const res = await ecosystemIpc.connectOutlookAccount({ displayName: account.displayName });
        if (res.success) {
          messageApi.success?.(
            t('ecosystem.connectors.accounts.reauthSuccessToast', {
              defaultValue: 'Re-authenticated {{account}}.',
              account: account.displayName,
            })
          );
          await loadAccounts();
        } else {
          setErrorBanner('error' in res ? res.error : t('ecosystem.connectors.accounts.connectFailed'));
        }
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : t('ecosystem.connectors.accounts.connectFailed'));
      } finally {
        setReauthingId(null);
      }
      return;
    }

    openAddModal('imap', account);
  };

  const filteredAccounts = useMemo(() => {
    return accounts.filter((acct) => {
      if (filterTab === 'all') return true;
      if (filterTab === 'mail') return acct.domain === 'mail';
      if (filterTab === 'social')
        return (
          (acct.domain === 'social' || acct.domain === 'messaging') && acct.ingestionMode !== 'web_notification_mirror'
        );
      if (filterTab === 'health') return acct.domain === 'health';
      if (filterTab === 'mirror') return acct.ingestionMode === 'web_notification_mirror';
      return true;
    });
  }, [accounts, filterTab]);

  const counts = useMemo(() => {
    let live = 0;
    let authRequired = 0;
    let readOnly = 0;
    let mirror = 0;
    for (const a of accounts) {
      if (a.enabled && a.status === 'live') live += 1;
      if (a.status === 'auth_required' || a.status === 'unconnected') authRequired += 1;
      if (a.autonomyMode === 'read_only') readOnly += 1;
      if (a.ingestionMode === 'web_notification_mirror') mirror += 1;
    }
    return { total: accounts.length, live, authRequired, readOnly, mirror };
  }, [accounts]);

  return (
    <section
      className='flex flex-col gap-12px w-full min-w-0'
      data-testid='connected-accounts-hub'
      aria-label={t('ecosystem.connectors.accounts.title', { defaultValue: 'Connected Accounts' })}
    >
      {messageContextHolder}

      {/* Header & Quick Actions */}
      <div className='flex flex-wrap items-center justify-between gap-10px'>
        <div className='min-w-0'>
          <div className='flex items-center gap-8px'>
            <LinkCloud size={18} className='text-primary shrink-0' />
            <h3 className='text-base font-bold text-t-primary m-0'>
              {t('ecosystem.connectors.accounts.title', { defaultValue: 'Connected Accounts' })}
            </h3>
            <Tag size='small' bordered={false}>
              {counts.total}
            </Tag>
            {counts.authRequired > 0 && (
              <Tag size='small' color='red' data-testid='accounts-reauth-count-badge'>
                {t('ecosystem.connectors.accounts.needsReauthBadge', {
                  defaultValue: '{{count}} need re-auth',
                  count: counts.authRequired,
                })}
              </Tag>
            )}
          </div>
          {!compact && (
            <p className='text-xs text-t-secondary m-0 mt-2px'>
              {t('ecosystem.connectors.accounts.subtitle', {
                defaultValue:
                  'Manage multi-account Gmail, Outlook, IMAP, Instagram, Facebook Pages, Health wearables, and Social Browser mirror sessions.',
              })}
            </p>
          )}
        </div>

        <div className='flex flex-wrap items-center gap-8px'>
          <Button
            size='small'
            type='secondary'
            icon={<Refresh size={13} />}
            loading={loading}
            onClick={() => void loadAccounts()}
            aria-label={t('ecosystem.connectors.accounts.refreshBtn', { defaultValue: 'Refresh accounts' })}
          >
            {t('ecosystem.connectors.accounts.refreshBtn', { defaultValue: 'Refresh' })}
          </Button>
          <Button
            size='small'
            type='outline'
            icon={<Browser size={13} />}
            data-testid='accounts-open-social-browser-btn'
            onClick={navigateSocialBrowser}
          >
            {t('ecosystem.connectors.accounts.socialBrowserBtn', { defaultValue: 'Social Browser' })}
          </Button>
          <Button
            size='small'
            type='secondary'
            icon={<SunOne size={13} />}
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent(OPEN_ONBOARDING_EVENT, { detail: { startStepId: 'google_workspace' } })
              )
            }
          >
            {t('common.onboarding.guidedSetup', { defaultValue: 'Guided Setup' })}
          </Button>
          <Button
            size='small'
            type='primary'
            icon={<AddOne size={13} />}
            data-testid='accounts-add-btn'
            onClick={() => openAddModal('gmail', null)}
          >
            {t('ecosystem.connectors.accounts.addAccountBtn', { defaultValue: 'Add Account' })}
          </Button>
        </div>
      </div>

      {/* Filter Bar + Compact Metrics */}
      <div className='flex flex-wrap items-center justify-between gap-10px'>
        <Radio.Group
          type='button'
          size='small'
          value={filterTab}
          onChange={(val) => setFilterTab(val as AccountFilterTab)}
          aria-label={t('ecosystem.connectors.accounts.filterAria', { defaultValue: 'Filter connected accounts' })}
        >
          <Radio value='all'>
            {t('ecosystem.connectors.accounts.filterAll', { defaultValue: 'All' })} ({counts.total})
          </Radio>
          <Radio value='mail'>{t('ecosystem.connectors.accounts.filterMail', { defaultValue: 'Mail' })}</Radio>
          <Radio value='social'>
            {t('ecosystem.connectors.accounts.filterSocial', { defaultValue: 'Social API' })}
          </Radio>
          <Radio value='mirror'>
            {t('ecosystem.connectors.accounts.filterMirror', { defaultValue: 'Social Browser' })} ({counts.mirror})
          </Radio>
          <Radio value='health'>{t('ecosystem.connectors.accounts.filterHealth', { defaultValue: 'Health' })}</Radio>
        </Radio.Group>

        <div className='flex flex-wrap items-center gap-6px text-11px text-t-tertiary'>
          <Tag size='small' color='green' bordered={false}>
            {t('ecosystem.connectors.accounts.statLive', { defaultValue: '{{count}} live', count: counts.live })}
          </Tag>
          <Tag size='small' color='arcoblue' bordered={false}>
            {t('ecosystem.connectors.accounts.statReadOnly', {
              defaultValue: '{{count}} read-only',
              count: counts.readOnly,
            })}
          </Tag>
        </div>
      </div>

      {errorBanner && <Alert type='error' content={errorBanner} closable onClose={() => setErrorBanner(null)} />}

      {/* Account List */}
      {loading && accounts.length === 0 ? (
        <Skeleton text={{ rows: 4 }} animation />
      ) : filteredAccounts.length === 0 ? (
        <Card bordered className='rounded-xl bg-1 border-b-light'>
          <Empty
            description={t('ecosystem.connectors.accounts.emptyDescription', {
              defaultValue:
                'No connected accounts in this category yet. Connect Gmail, Outlook, IMAP, Instagram, Facebook Pages, Health Connect, or open the Social Browser for personal WhatsApp/IG/FB.',
            })}
          />
          <div className='flex flex-wrap items-center justify-center gap-8px mt-12px'>
            <Button size='small' type='primary' icon={<Mail size={13} />} onClick={() => openAddModal('gmail', null)}>
              Gmail
            </Button>
            <Button
              size='small'
              type='secondary'
              icon={<Mail size={13} />}
              onClick={() => openAddModal('outlook', null)}
            >
              Outlook
            </Button>
            <Button size='small' type='secondary' icon={<Key size={13} />} onClick={() => openAddModal('imap', null)}>
              IMAP
            </Button>
            <Button
              size='small'
              type='secondary'
              icon={<LinkCloud size={13} />}
              onClick={() => openAddModal('instagram', null)}
            >
              Instagram
            </Button>
            <Button
              size='small'
              type='secondary'
              icon={<LinkCloud size={13} />}
              onClick={() => openAddModal('facebook_page', null)}
            >
              Facebook Page
            </Button>
            <Button
              size='small'
              type='secondary'
              icon={<Heart size={13} />}
              onClick={() => openAddModal('health', null)}
            >
              Health
            </Button>
            <Button size='small' type='outline' icon={<Browser size={13} />} onClick={navigateSocialBrowser}>
              {t('ecosystem.connectors.accounts.socialBrowserBtn', { defaultValue: 'Social Browser' })}
            </Button>
          </div>
        </Card>
      ) : (
        <div className='flex flex-col gap-10px' data-testid='connected-accounts-list'>
          {filteredAccounts.map((account) => {
            const needsReauth = account.status === 'auth_required' || account.status === 'unconnected';
            const pushOnly = isPushOrMirrorMode(account);
            const neverLabel = t('ecosystem.connectors.accounts.neverSynced', { defaultValue: 'Never synced' });

            return (
              <Card
                key={account.id}
                bordered
                className='rounded-xl bg-1 border-b-light'
                bodyStyle={{ padding: '12px 14px' }}
                data-testid={`connected-account-card-${account.id}`}
              >
                <div className='flex flex-col gap-8px'>
                  <div className='flex flex-wrap items-start justify-between gap-10px'>
                    <div className='flex items-start gap-10px min-w-0 flex-1'>
                      <div className='w-32px h-32px rounded-8px bg-2 border border-b-light flex items-center justify-center shrink-0 mt-2px'>
                        {providerIcon(account)}
                      </div>
                      <div className='flex flex-col gap-4px min-w-0'>
                        <div className='flex flex-wrap items-center gap-6px'>
                          <span className='text-sm font-semibold text-t-primary truncate'>{account.displayName}</span>
                          <Tag size='small' bordered={false}>
                            {providerDisplayLabel(account.provider)}
                          </Tag>
                          <Tag
                            size='small'
                            color={statusTagColor(account.status)}
                            data-testid={`account-status-${account.id}`}
                          >
                            {account.status.replace('_', ' ')}
                          </Tag>
                          {account.autonomyMode === 'read_only' && (
                            <Tag
                              size='small'
                              color='arcoblue'
                              icon={<Lock size={11} />}
                              data-testid={`account-readonly-${account.id}`}
                            >
                              {t('ecosystem.connectors.accounts.readOnlyBadge', { defaultValue: 'Read-only' })}
                            </Tag>
                          )}
                          {account.ingestionMode === 'web_notification_mirror' && (
                            <Tag size='small' color='purple' bordered={false}>
                              {t('ecosystem.connectors.accounts.mirrorBadge', { defaultValue: 'Web Mirror' })}
                            </Tag>
                          )}
                        </div>
                        <div className='flex flex-wrap items-center gap-12px text-11px text-t-tertiary'>
                          <span className='font-mono truncate'>{account.accountHandle}</span>
                          <span className='inline-flex items-center gap-4px'>
                            <Time size={11} />
                            {t('ecosystem.connectors.accounts.lastSyncedLabel', {
                              defaultValue: 'Last synced: {{time}}',
                              time: formatSyncTimestamp(account.lastSyncedAt, neverLabel),
                            })}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Controls */}
                    <div className='flex flex-wrap items-center gap-8px shrink-0'>
                      <Tooltip
                        content={
                          account.enabled
                            ? t('ecosystem.connectors.accounts.disableTooltip', { defaultValue: 'Pause account sync' })
                            : t('ecosystem.connectors.accounts.enableTooltip', { defaultValue: 'Enable account sync' })
                        }
                      >
                        <Switch
                          size='small'
                          checked={account.enabled}
                          loading={togglingId === account.id}
                          aria-label={t('ecosystem.connectors.accounts.toggleEnabledAria', {
                            defaultValue: 'Enable or disable {{account}}',
                            account: account.displayName,
                          })}
                          onChange={(checked) => void handleToggleEnabled(account, checked)}
                        />
                      </Tooltip>

                      {account.ingestionMode === 'web_notification_mirror' && !needsReauth && (
                        <Button
                          size='small'
                          type='outline'
                          icon={<Browser size={12} />}
                          data-testid={`account-open-social-browser-${account.id}`}
                          onClick={navigateSocialBrowser}
                        >
                          {t('ecosystem.connectors.accounts.socialBrowserBtn', { defaultValue: 'Social Browser' })}
                        </Button>
                      )}

                      {needsReauth ? (
                        <Button
                          size='small'
                          type='primary'
                          status='warning'
                          icon={<Key size={12} />}
                          loading={reauthingId === account.id}
                          data-testid={`account-reauth-${account.id}`}
                          onClick={() => void handleReauth(account)}
                        >
                          {t('ecosystem.connectors.accounts.reauthBtn', { defaultValue: 'Re-authenticate' })}
                        </Button>
                      ) : (
                        <Tooltip
                          content={
                            pushOnly
                              ? t('ecosystem.connectors.accounts.pushOnlySyncTooltip', {
                                  defaultValue:
                                    'Updates automatically from the Social Browser or companion push route.',
                                })
                              : !account.enabled
                                ? t('ecosystem.connectors.accounts.disabledSyncTooltip', {
                                    defaultValue: 'Enable this account to run a sync.',
                                  })
                                : t('ecosystem.connectors.accounts.syncNowTooltip', {
                                    defaultValue: 'Fetch latest read-only activity now',
                                  })
                          }
                        >
                          <Button
                            size='small'
                            type='secondary'
                            icon={<Refresh size={12} />}
                            disabled={!account.enabled || pushOnly}
                            loading={syncingId === account.id}
                            data-testid={`account-sync-${account.id}`}
                            onClick={() => void handleSyncNow(account)}
                          >
                            {t('ecosystem.connectors.syncNow', { defaultValue: 'Sync now' })}
                          </Button>
                        </Tooltip>
                      )}

                      <Popconfirm
                        title={t('ecosystem.connectors.accounts.removeConfirmTitle', {
                          defaultValue: 'Remove {{account}}?',
                          account: account.displayName,
                        })}
                        content={t('ecosystem.connectors.accounts.removeConfirmDesc', {
                          defaultValue: 'This disconnects the account and removes its stored vault credentials.',
                        })}
                        okText={t('ecosystem.connectors.accounts.removeBtn', { defaultValue: 'Remove' })}
                        cancelText={t('ecosystem.common.cancel', { defaultValue: 'Cancel' })}
                        onOk={() => void handleRemoveAccount(account)}
                      >
                        <Button
                          size='small'
                          type='text'
                          status='danger'
                          icon={<Delete size={13} />}
                          loading={removingId === account.id}
                          data-testid={`account-remove-${account.id}`}
                          aria-label={t('ecosystem.connectors.accounts.removeAria', {
                            defaultValue: 'Remove {{account}}',
                            account: account.displayName,
                          })}
                        />
                      </Popconfirm>
                    </div>
                  </div>

                  {account.lastError && (
                    <Alert
                      type={needsReauth ? 'error' : 'warning'}
                      content={account.lastError}
                      data-testid={`account-error-${account.id}`}
                    />
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <AddConnectedAccountModal
        visible={modalVisible}
        initialProvider={modalInitialProvider}
        reauthAccount={reauthAccount}
        onClose={() => {
          setModalVisible(false);
          setReauthAccount(null);
        }}
        onConnected={() => void loadAccounts()}
        onOpenSocialBrowser={navigateSocialBrowser}
        onOpenQrPairing={onOpenQrPairing}
      />
    </section>
  );
};
