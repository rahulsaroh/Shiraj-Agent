/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Input, Message, Space, Switch, Tag, Tooltip } from '@arco-design/web-react';
import { Browser, PauseOne, Play, Refresh, Remind, Shield, World } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { SocialAccount, SocialProvider } from '@/common/socialBrowser';
import { AccountSidebar } from './AccountSidebar';
import { AddAccountModal } from './AddAccountModal';
import { SafeDraftPrefillDrawer } from './SafeDraftPrefillDrawer';
import { SendPolicyConsentModal } from './SendPolicyConsentModal';
import { useSocialBrowser } from './useSocialBrowser';

export const SocialBrowserHub: React.FC = () => {
  const { t } = useTranslation();
  const [messageApi, messageContextHolder] = Message.useMessage();
  const {
    state,
    desktopSupported,
    challengeBanner,
    dismissChallengeBanner,
    addAccount,
    removeAccount,
    renameAccount,
    setAccountMuted,
    updateSettings,
    selectAccount,
    reloadAccount,
    navigateAccount,
    setBounds,
    setVisible,
    prefillDraft,
    recordConsent,
    updateSendPolicy,
    setSendKillSwitch,
    executeApprovedSend,
  } = useSocialBrowser();

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [addModalVisible, setAddModalVisible] = useState<boolean>(false);
  const [drawerVisible, setDrawerVisible] = useState<boolean>(false);
  const [policyAccountId, setPolicyAccountId] = useState<string | null>(null);
  const [urlInput, setUrlInput] = useState<string>('');

  const activeAccount = useMemo<SocialAccount | null>(
    () => state.accounts.find((a) => a.id === state.activeAccountId) ?? null,
    [state.accounts, state.activeAccountId]
  );

  const policyAccount = useMemo<SocialAccount | null>(
    () => (policyAccountId ? (state.accounts.find((a) => a.id === policyAccountId) ?? null) : null),
    [state.accounts, policyAccountId]
  );

  useEffect(() => {
    setUrlInput(activeAccount?.lastUrl ?? '');
  }, [activeAccount?.id, activeAccount?.lastUrl]);

  // Hide native WebContentsView whenever any modal/drawer is open so overlays are never occluded
  const overlayOpen = addModalVisible || drawerVisible || Boolean(policyAccount);

  const syncBounds = useCallback(() => {
    const el = viewportRef.current;
    if (!el || !desktopSupported) return;
    const rect = el.getBoundingClientRect();
    void setBounds({
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    });
  }, [desktopSupported, setBounds]);

  useEffect(() => {
    if (!desktopSupported) return;
    const shouldShow = Boolean(activeAccount) && !overlayOpen;
    void setVisible(shouldShow);
    if (shouldShow) {
      syncBounds();
    }
    return () => {
      void setVisible(false);
    };
  }, [desktopSupported, activeAccount, overlayOpen, setVisible, syncBounds]);

  useEffect(() => {
    if (!desktopSupported || !viewportRef.current) return;
    const el = viewportRef.current;
    const observer = new ResizeObserver(() => {
      syncBounds();
    });
    observer.observe(el);
    window.addEventListener('resize', syncBounds);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', syncBounds);
    };
  }, [desktopSupported, syncBounds]);

  const handleAddAccount = async (provider: SocialProvider, label: string): Promise<void> => {
    const res = await addAccount({ provider, label });
    if (res.ok) {
      messageApi.success?.(t('socialBrowser.accountAdded', { defaultValue: 'Account added' }));
    } else if (res.error) {
      messageApi.error?.(res.error);
    }
  };

  const handleNavigate = async (): Promise<void> => {
    if (!activeAccount || !urlInput.trim()) return;
    const res = await navigateAccount({ accountId: activeAccount.id, url: urlInput.trim() });
    if (!res.ok && res.error) {
      messageApi.error?.(res.error);
    }
  };

  return (
    <div className='flex flex-col h-full w-full bg-1 overflow-hidden' data-testid='social-browser-hub'>
      {messageContextHolder}
      {/* Top Toolbar */}
      <div className='px-16px py-10px border-b border-b-light bg-2 flex flex-wrap items-center justify-between gap-12px'>
        <div className='flex items-center gap-10px min-w-0 flex-1'>
          <Browser size={18} className='text-primary-6 shrink-0' />
          {activeAccount ? (
            <div className='flex items-center gap-8px flex-1 min-w-0 max-w-520px'>
              <Button
                size='small'
                type='secondary'
                icon={<Refresh size={14} />}
                aria-label={t('socialBrowser.reload', { defaultValue: 'Reload' })}
                onClick={() => void reloadAccount(activeAccount.id)}
              />
              <Input
                size='small'
                value={urlInput}
                onChange={setUrlInput}
                onPressEnter={() => void handleNavigate()}
                placeholder={t('socialBrowser.urlPlaceholder', { defaultValue: 'https://...' })}
                prefix={<World size={13} />}
              />
              <Button size='small' type='secondary' onClick={() => void handleNavigate()}>
                {t('socialBrowser.openUrl', { defaultValue: 'Go' })}
              </Button>
            </div>
          ) : (
            <div className='flex flex-col min-w-0'>
              <span className='text-14px font-600 text-t-primary'>
                {t('socialBrowser.title', { defaultValue: 'Social Browser' })}
              </span>
              <span className='text-11px text-t-secondary truncate'>
                {t('socialBrowser.subtitle', {
                  defaultValue:
                    'Log into WhatsApp Web, Instagram, Facebook & Messenger side by side with local notification capture',
                })}
              </span>
            </div>
          )}
        </div>

        <Space size={12} wrap>
          <Tooltip content={t('socialBrowser.nativeNotifications', { defaultValue: 'OS Toasts' })}>
            <div className='inline-flex items-center gap-6px'>
              <span className='text-12px text-t-secondary'>
                {t('socialBrowser.nativeNotifications', { defaultValue: 'OS Toasts' })}
              </span>
              <Switch
                size='small'
                checked={state.settings.showNativeNotifications}
                onChange={(checked) => void updateSettings({ showNativeNotifications: checked })}
              />
            </div>
          </Tooltip>

          <Tooltip content={t('socialBrowser.unreadFallback', { defaultValue: 'Title Unread Counter' })}>
            <div className='inline-flex items-center gap-6px'>
              <span className='text-12px text-t-secondary'>
                {t('socialBrowser.unreadFallback', { defaultValue: 'Title Unread Counter' })}
              </span>
              <Switch
                size='small'
                checked={state.settings.enableTitleUnreadFallback}
                onChange={(checked) => void updateSettings({ enableTitleUnreadFallback: checked })}
              />
            </div>
          </Tooltip>

          <Button
            size='small'
            type={state.settings.globalPaused ? 'primary' : 'secondary'}
            status={state.settings.globalPaused ? 'danger' : 'default'}
            icon={state.settings.globalPaused ? <Play size={14} /> : <PauseOne size={14} />}
            onClick={() => void updateSettings({ globalPaused: !state.settings.globalPaused })}
            data-testid='social-global-pause-btn'
          >
            {t('socialBrowser.globalPause', { defaultValue: 'Global Pause' })}
          </Button>

          <Button
            size='small'
            type='secondary'
            icon={<Remind size={14} />}
            onClick={() => setDrawerVisible(true)}
            data-testid='social-open-drawer-btn'
          >
            {t('socialBrowser.drawerButton', { defaultValue: 'Activity & Replies' })}
            {state.recentEvents.length > 0 && (
              <Tag size='small' color='arcoblue' className='ml-6px'>
                {state.recentEvents.length}
              </Tag>
            )}
          </Button>
        </Space>
      </div>

      {/* Status Banners */}
      {!desktopSupported && (
        <Alert
          banner
          type='info'
          content={t('socialBrowser.desktopOnlyNotice', {
            defaultValue: 'In-app Social Browser tabs require the AionUi Desktop app.',
          })}
        />
      )}

      {state.settings.globalPaused && (
        <Alert
          banner
          type='warning'
          content={t('socialBrowser.globalPausedBanner', {
            defaultValue:
              'Global Pause is active — notification capture and outbound sends are paused across all accounts.',
          })}
        />
      )}

      {challengeBanner && (
        <Alert
          banner
          closable
          type='error'
          onClose={dismissChallengeBanner}
          content={`${challengeBanner.label}: ${challengeBanner.challenge.detail || challengeBanner.challenge.kind || 'Verification required'}`}
        />
      )}

      {activeAccount?.sendKillSwitch && (
        <Alert
          banner
          type='error'
          icon={<Shield size={15} />}
          content={
            <div className='flex items-center justify-between gap-12px'>
              <span>
                {t('socialBrowser.killSwitchBanner', {
                  label: activeAccount.label,
                  reason: activeAccount.autoTripReason || 'manual',
                  defaultValue: `Sending is paused for ${activeAccount.label} (${activeAccount.autoTripReason || 'manual'}). Review the tab and reset the kill switch when ready.`,
                })}
              </span>
              <Button
                size='mini'
                type='primary'
                status='success'
                onClick={() => void setSendKillSwitch({ accountId: activeAccount.id, active: false })}
              >
                {t('socialBrowser.resetKillSwitch', { defaultValue: 'Reset Kill Switch' })}
              </Button>
            </div>
          }
        />
      )}

      {/* Main Split Workspace */}
      <div className='flex-1 flex min-h-0 overflow-hidden'>
        <AccountSidebar
          accounts={state.accounts}
          activeAccountId={state.activeAccountId}
          onSelect={(id) => void selectAccount(id)}
          onOpenAdd={() => setAddModalVisible(true)}
          onRename={async (accountId, label) => {
            const res = await renameAccount({ accountId, label });
            if (res.ok) messageApi.success?.(t('socialBrowser.accountRenamed', { defaultValue: 'Account renamed' }));
          }}
          onToggleMute={async (accountId, muted) => {
            await setAccountMuted({ accountId, muted });
          }}
          onReload={async (accountId) => {
            await reloadAccount(accountId);
          }}
          onRemove={async (accountId, clearSessionData) => {
            const res = await removeAccount(accountId, clearSessionData);
            if (res.ok) messageApi.info?.(t('socialBrowser.accountRemoved', { defaultValue: 'Account removed' }));
          }}
          onOpenSendPolicy={(account) => setPolicyAccountId(account.id)}
        />

        <div
          ref={viewportRef}
          className='flex-1 relative bg-1 flex items-center justify-center overflow-hidden'
          data-testid='social-browser-viewport'
        >
          {!activeAccount && (
            <div className='text-center max-w-380px p-24px flex flex-col items-center gap-12px'>
              <Browser size={36} className='text-t-tertiary' />
              <div className='text-14px font-600 text-t-primary'>
                {t('socialBrowser.selectAccountPrompt', {
                  defaultValue: 'Select an account from the left to open its live session.',
                })}
              </div>
              <Button type='primary' onClick={() => setAddModalVisible(true)}>
                {t('socialBrowser.addAccount', { defaultValue: 'Add Account' })}
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* Modals & Drawers */}
      <AddAccountModal
        visible={addModalVisible}
        onCancel={() => setAddModalVisible(false)}
        onSubmit={handleAddAccount}
      />

      <SendPolicyConsentModal
        visible={Boolean(policyAccount)}
        account={policyAccount}
        onCancel={() => setPolicyAccountId(null)}
        onRecordConsent={async (accountId, accepted) => {
          await recordConsent({ accountId, accepted });
        }}
        onUpdatePolicy={async (params) => {
          const res = await updateSendPolicy({
            accountId: params.accountId,
            sendMode: params.sendMode,
            autoStockReply: {
              enabled: params.autoStockEnabled,
              template: params.template,
              allowedClasses: params.allowedClasses,
              whitelistedContacts: params.whitelistedContacts,
            },
          });
          if (res.ok) {
            messageApi.success?.(t('socialBrowser.policySaved', { defaultValue: 'Send policy updated' }));
          } else if (res.error) {
            messageApi.error?.(res.error);
          }
        }}
        onToggleKillSwitch={async (accountId, active) => {
          await setSendKillSwitch({ accountId, active });
        }}
      />

      <SafeDraftPrefillDrawer
        visible={drawerVisible}
        activeAccount={activeAccount}
        recentEvents={state.recentEvents}
        auditLog={state.auditLog}
        onClose={() => setDrawerVisible(false)}
        onPrefillDraft={prefillDraft}
        onExecuteApprovedSend={executeApprovedSend}
      />
    </div>
  );
};
