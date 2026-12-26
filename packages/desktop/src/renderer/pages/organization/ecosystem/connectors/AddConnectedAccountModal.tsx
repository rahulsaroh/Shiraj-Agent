/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Alert, Button, Input, InputNumber, Modal, Radio, Select, Switch } from '@arco-design/web-react';
import { Browser, Heart, Key, LinkCloud, Lock, Mail } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { ecosystem as ecosystemIpc } from '@/common/adapter/ipcBridge';
import type { EcoConnectedAccount } from '@/common/triage/types';

export type AddAccountProviderChoice =
  | 'gmail'
  | 'outlook'
  | 'imap'
  | 'instagram'
  | 'facebook_page'
  | 'health'
  | 'social_browser';

export type AddConnectedAccountModalProps = {
  visible: boolean;
  initialProvider?: AddAccountProviderChoice;
  reauthAccount?: EcoConnectedAccount | null;
  onClose: () => void;
  onConnected: (account?: EcoConnectedAccount) => void;
  onOpenSocialBrowser?: () => void;
  onOpenQrPairing?: () => void;
};

export const AddConnectedAccountModal: React.FC<AddConnectedAccountModalProps> = ({
  visible,
  initialProvider = 'gmail',
  reauthAccount = null,
  onClose,
  onConnected,
  onOpenSocialBrowser,
  onOpenQrPairing,
}) => {
  const { t } = useTranslation();
  const [provider, setProvider] = useState<AddAccountProviderChoice>(initialProvider);
  const [busy, setBusy] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Outlook OAuth fields
  const [outlookLabel, setOutlookLabel] = useState<string>('');

  // IMAP fields (password strictly transient & scrubbed on save/close)
  const [imapEmail, setImapEmail] = useState<string>('');
  const [imapLabel, setImapLabel] = useState<string>('');
  const [imapHost, setImapHost] = useState<string>('');
  const [imapPort, setImapPort] = useState<number>(993);
  const [imapUsername, setImapUsername] = useState<string>('');
  const [imapPassword, setImapPassword] = useState<string>('');
  const [imapMailbox, setImapMailbox] = useState<string>('INBOX');
  const [imapSecure, setImapSecure] = useState<boolean>(true);

  // Instagram Business / Creator fields
  const [igUserId, setIgUserId] = useState<string>('');
  const [igUsername, setIgUsername] = useState<string>('');
  const [igAccountType, setIgAccountType] = useState<'instagram_business' | 'instagram_creator'>('instagram_business');
  const [igToken, setIgToken] = useState<string>('');

  // Facebook Page fields
  const [fbPageId, setFbPageId] = useState<string>('');
  const [fbPageName, setFbPageName] = useState<string>('');
  const [fbToken, setFbToken] = useState<string>('');

  // Health fields
  const [healthProvider, setHealthProvider] = useState<'health_connect' | 'fitbit' | 'oura'>('health_connect');
  const [healthLabel, setHealthLabel] = useState<string>('');
  const [healthToken, setHealthToken] = useState<string>('');

  const scrubSecrets = (): void => {
    setImapPassword('');
    setIgToken('');
    setFbToken('');
    setHealthToken('');
  };

  useEffect(() => {
    if (!visible) {
      scrubSecrets();
      setErrorMsg(null);
      return;
    }

    setErrorMsg(null);
    if (reauthAccount) {
      if (reauthAccount.provider === 'gmail') {
        setProvider('gmail');
      } else if (reauthAccount.provider === 'outlook') {
        setProvider('outlook');
        setOutlookLabel(reauthAccount.displayName);
      } else if (reauthAccount.provider === 'imap') {
        setProvider('imap');
        setImapEmail(reauthAccount.accountHandle);
        setImapUsername(reauthAccount.accountHandle);
        setImapLabel(reauthAccount.displayName);
      } else if (reauthAccount.provider === 'instagram_business' || reauthAccount.provider === 'instagram_creator') {
        setProvider('instagram');
        setIgUserId(reauthAccount.externalAccountId);
        setIgUsername(reauthAccount.accountHandle.replace(/^@/, ''));
        setIgAccountType(reauthAccount.provider);
      } else if (reauthAccount.provider === 'facebook_page') {
        setProvider('facebook_page');
        setFbPageId(reauthAccount.externalAccountId);
        setFbPageName(reauthAccount.displayName);
      } else if (
        reauthAccount.provider === 'fitbit' ||
        reauthAccount.provider === 'oura' ||
        reauthAccount.provider === 'health_connect'
      ) {
        setProvider('health');
        setHealthProvider(reauthAccount.provider);
        setHealthLabel(reauthAccount.displayName);
      } else {
        setProvider('social_browser');
      }
    } else {
      setProvider(initialProvider);
    }

    return () => {
      scrubSecrets();
    };
  }, [visible, initialProvider, reauthAccount]);

  const handleClose = (): void => {
    scrubSecrets();
    setErrorMsg(null);
    onClose();
  };

  const handleConnectGmail = async (): Promise<void> => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await ecosystemIpc.connectGoogleWorkspace({
        services: ['gmail'],
      });
      if (!res.success) {
        setErrorMsg('error' in res ? res.error : t('ecosystem.connectors.accounts.connectFailed'));
        return;
      }
      onConnected();
      handleClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('ecosystem.connectors.accounts.connectFailed'));
    } finally {
      setBusy(false);
    }
  };

  const handleConnectOutlook = async (): Promise<void> => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await ecosystemIpc.connectOutlookAccount({
        displayName: outlookLabel.trim() || undefined,
      });
      if (!res.success) {
        setErrorMsg('error' in res ? res.error : t('ecosystem.connectors.accounts.connectFailed'));
        return;
      }
      onConnected(res.data);
      handleClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('ecosystem.connectors.accounts.connectFailed'));
    } finally {
      setBusy(false);
    }
  };

  const handleConnectImap = async (): Promise<void> => {
    const cleanHost = imapHost.trim();
    const cleanUser = imapUsername.trim();
    const cleanEmail = (imapEmail.trim() || cleanUser).toLowerCase();
    if (!cleanHost || !cleanUser || !imapPassword) {
      setErrorMsg(
        t('ecosystem.connectors.accounts.imapValidationError', {
          defaultValue: 'Please provide IMAP host, username, and app password.',
        })
      );
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await ecosystemIpc.connectImapAccount({
        email: cleanEmail,
        displayName: imapLabel.trim() || cleanEmail,
        host: cleanHost,
        port: Number(imapPort) || 993,
        username: cleanUser,
        password: imapPassword,
        mailbox: imapMailbox.trim() || 'INBOX',
        secure: imapSecure,
      });
      if (!res.success) {
        setErrorMsg('error' in res ? res.error : t('ecosystem.connectors.accounts.connectFailed'));
        return;
      }
      onConnected(res.data);
      handleClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('ecosystem.connectors.accounts.connectFailed'));
    } finally {
      scrubSecrets();
      setBusy(false);
    }
  };

  const handleConnectInstagram = async (): Promise<void> => {
    if (!igUserId.trim() || !igToken.trim()) {
      setErrorMsg(
        t('ecosystem.connectors.accounts.instagramValidationError', {
          defaultValue: 'Instagram User ID and access token are required.',
        })
      );
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await ecosystemIpc.connectInstagramAccount({
        igUserId: igUserId.trim(),
        username: igUsername.trim() || igUserId.trim(),
        accountType: igAccountType,
        accessToken: igToken.trim(),
      });
      if (!res.success) {
        setErrorMsg('error' in res ? res.error : t('ecosystem.connectors.accounts.connectFailed'));
        return;
      }
      onConnected(res.data);
      handleClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('ecosystem.connectors.accounts.connectFailed'));
    } finally {
      scrubSecrets();
      setBusy(false);
    }
  };

  const handleConnectFacebookPage = async (): Promise<void> => {
    if (!fbPageId.trim() || !fbToken.trim()) {
      setErrorMsg(
        t('ecosystem.connectors.accounts.facebookValidationError', {
          defaultValue: 'Facebook Page ID and Page access token are required.',
        })
      );
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await ecosystemIpc.connectFacebookPageAccount({
        pageId: fbPageId.trim(),
        pageName: fbPageName.trim() || fbPageId.trim(),
        accessToken: fbToken.trim(),
      });
      if (!res.success) {
        setErrorMsg('error' in res ? res.error : t('ecosystem.connectors.accounts.connectFailed'));
        return;
      }
      onConnected(res.data);
      handleClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('ecosystem.connectors.accounts.connectFailed'));
    } finally {
      scrubSecrets();
      setBusy(false);
    }
  };

  const handleConnectHealth = async (): Promise<void> => {
    if (healthProvider !== 'health_connect' && !healthToken.trim()) {
      setErrorMsg(
        t('ecosystem.connectors.accounts.healthTokenRequired', {
          defaultValue: 'Please provide an OAuth access token for Fitbit or Oura.',
        })
      );
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await ecosystemIpc.connectHealthAccount({
        provider: healthProvider,
        displayName: healthLabel.trim() || undefined,
        accessToken: healthProvider === 'health_connect' ? undefined : healthToken.trim(),
      });
      if (!res.success) {
        setErrorMsg('error' in res ? res.error : t('ecosystem.connectors.accounts.connectFailed'));
        return;
      }
      onConnected(res.data);
      handleClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('ecosystem.connectors.accounts.connectFailed'));
    } finally {
      scrubSecrets();
      setBusy(false);
    }
  };

  const modalTitle = reauthAccount
    ? t('ecosystem.connectors.accounts.reauthModalTitle', {
        defaultValue: 'Re-authenticate {{account}}',
        account: reauthAccount.displayName,
      })
    : t('ecosystem.connectors.accounts.addModalTitle', {
        defaultValue: 'Connect Account',
      });

  return (
    <Modal
      visible={visible}
      title={modalTitle}
      onCancel={handleClose}
      footer={null}
      unmountOnExit
      style={{ width: 'min(560px, 94vw)' }}
    >
      <div className='flex flex-col gap-14px' data-testid='add-connected-account-modal'>
        {!reauthAccount && (
          <div className='flex flex-col gap-6px'>
            <div className='text-xs font-medium text-t-secondary'>
              {t('ecosystem.connectors.accounts.chooseProvider', { defaultValue: 'Account Provider' })}
            </div>
            <Select
              value={provider}
              onChange={(val) => {
                setProvider(val as AddAccountProviderChoice);
                setErrorMsg(null);
              }}
              aria-label={t('ecosystem.connectors.accounts.chooseProvider', { defaultValue: 'Account Provider' })}
            >
              <Select.Option value='gmail'>
                {t('ecosystem.connectors.accounts.providerGmail', { defaultValue: 'Gmail (Google OAuth)' })}
              </Select.Option>
              <Select.Option value='outlook'>
                {t('ecosystem.connectors.accounts.providerOutlook', {
                  defaultValue: 'Outlook / Microsoft 365 (OAuth)',
                })}
              </Select.Option>
              <Select.Option value='imap'>
                {t('ecosystem.connectors.accounts.providerImap', { defaultValue: 'Generic IMAP Mail (Read-Only)' })}
              </Select.Option>
              <Select.Option value='instagram'>
                {t('ecosystem.connectors.accounts.providerInstagram', {
                  defaultValue: 'Instagram Business / Creator (Meta Graph)',
                })}
              </Select.Option>
              <Select.Option value='facebook_page'>
                {t('ecosystem.connectors.accounts.providerFacebookPage', {
                  defaultValue: 'Facebook Page (Meta Graph)',
                })}
              </Select.Option>
              <Select.Option value='health'>
                {t('ecosystem.connectors.accounts.providerHealth', {
                  defaultValue: 'Health (Health Connect / Fitbit / Oura)',
                })}
              </Select.Option>
              <Select.Option value='social_browser'>
                {t('ecosystem.connectors.accounts.providerSocialBrowser', {
                  defaultValue: 'Social Browser (Personal WhatsApp / IG / FB / Messenger)',
                })}
              </Select.Option>
            </Select>
          </div>
        )}

        {errorMsg && <Alert type='error' content={errorMsg} closable onClose={() => setErrorMsg(null)} />}

        {provider === 'gmail' && (
          <div className='flex flex-col gap-12px'>
            <Alert
              type='info'
              content={t('ecosystem.connectors.accounts.gmailHelp', {
                defaultValue:
                  'Opens Google OAuth in your browser with offline refresh token storage. You can connect multiple Gmail accounts.',
              })}
            />
            <div className='flex justify-end gap-8px'>
              <Button onClick={handleClose}>{t('ecosystem.common.cancel', { defaultValue: 'Cancel' })}</Button>
              <Button
                type='primary'
                icon={<LinkCloud size={14} />}
                loading={busy}
                onClick={() => void handleConnectGmail()}
              >
                {t('ecosystem.connectors.accounts.launchGoogleOauth', { defaultValue: 'Continue with Google OAuth' })}
              </Button>
            </div>
          </div>
        )}

        {provider === 'outlook' && (
          <div className='flex flex-col gap-12px'>
            <Alert
              type='info'
              content={t('ecosystem.connectors.accounts.outlookHelp', {
                defaultValue:
                  'Opens Microsoft Graph PKCE OAuth with read-only Mail.Read scope and encrypted refresh token storage.',
              })}
            />
            <Input
              value={outlookLabel}
              onChange={setOutlookLabel}
              prefix={<Mail size={14} />}
              placeholder={t('ecosystem.connectors.accounts.outlookLabelPlaceholder', {
                defaultValue: 'Optional display name (e.g. Personal Outlook)',
              })}
              aria-label={t('ecosystem.connectors.accounts.outlookLabel', { defaultValue: 'Outlook display name' })}
            />
            <div className='flex justify-end gap-8px'>
              <Button onClick={handleClose}>{t('ecosystem.common.cancel', { defaultValue: 'Cancel' })}</Button>
              <Button
                type='primary'
                icon={<LinkCloud size={14} />}
                loading={busy}
                onClick={() => void handleConnectOutlook()}
              >
                {t('ecosystem.connectors.accounts.launchMicrosoftOauth', {
                  defaultValue: 'Continue with Microsoft OAuth',
                })}
              </Button>
            </div>
          </div>
        )}

        {provider === 'imap' && (
          <div className='flex flex-col gap-10px' data-testid='imap-account-form'>
            <Alert
              type='info'
              content={t('ecosystem.connectors.accounts.imapHelp', {
                defaultValue:
                  'Strictly read-only IMAP (EXAMINE + BODY.PEEK). App password is encrypted in ConnectorCredentialVault and never read back to the UI.',
              })}
            />
            <div className='grid grid-cols-1 sm:grid-cols-2 gap-10px'>
              <Input
                value={imapEmail}
                onChange={setImapEmail}
                placeholder={t('ecosystem.connectors.accounts.imapEmailPlaceholder', {
                  defaultValue: 'Email address (e.g. you@domain.com)',
                })}
                aria-label={t('ecosystem.connectors.accounts.imapEmailLabel', { defaultValue: 'IMAP email address' })}
              />
              <Input
                value={imapLabel}
                onChange={setImapLabel}
                placeholder={t('ecosystem.connectors.accounts.imapDisplayNamePlaceholder', {
                  defaultValue: 'Display label (optional)',
                })}
                aria-label={t('ecosystem.connectors.accounts.imapDisplayNameLabel', {
                  defaultValue: 'IMAP display label',
                })}
              />
            </div>
            <div className='grid grid-cols-1 sm:grid-cols-3 gap-10px'>
              <div className='sm:col-span-2'>
                <Input
                  value={imapHost}
                  onChange={setImapHost}
                  placeholder={t('ecosystem.connectors.accounts.imapHostPlaceholder', {
                    defaultValue: 'IMAP host (e.g. imap.mail.me.com)',
                  })}
                  aria-label={t('ecosystem.connectors.accounts.imapHostLabel', { defaultValue: 'IMAP host' })}
                />
              </div>
              <InputNumber
                value={imapPort}
                min={1}
                max={65535}
                onChange={(val) => setImapPort(typeof val === 'number' ? val : 993)}
                placeholder='993'
                aria-label={t('ecosystem.connectors.accounts.imapPortLabel', { defaultValue: 'IMAP port' })}
              />
            </div>
            <div className='grid grid-cols-1 sm:grid-cols-2 gap-10px'>
              <Input
                value={imapUsername}
                onChange={setImapUsername}
                placeholder={t('ecosystem.connectors.accounts.imapUsernamePlaceholder', {
                  defaultValue: 'Username / login',
                })}
                aria-label={t('ecosystem.connectors.accounts.imapUsernameLabel', { defaultValue: 'IMAP username' })}
              />
              <Input.Password
                value={imapPassword}
                onChange={setImapPassword}
                prefix={<Lock size={13} />}
                placeholder={t('ecosystem.connectors.accounts.imapPasswordPlaceholder', {
                  defaultValue: 'App-specific password',
                })}
                aria-label={t('ecosystem.connectors.accounts.imapPasswordLabel', { defaultValue: 'IMAP app password' })}
                autoComplete='new-password'
              />
            </div>
            <div className='flex flex-wrap items-center justify-between gap-10px'>
              <Input
                style={{ width: 180 }}
                value={imapMailbox}
                onChange={setImapMailbox}
                placeholder='INBOX'
                aria-label={t('ecosystem.connectors.accounts.imapMailboxLabel', { defaultValue: 'IMAP mailbox' })}
              />
              <div className='flex items-center gap-8px text-xs text-t-secondary'>
                <span>{t('ecosystem.connectors.accounts.imapTlsLabel', { defaultValue: 'Require TLS (993)' })}</span>
                <Switch
                  size='small'
                  checked={imapSecure}
                  onChange={setImapSecure}
                  aria-label={t('ecosystem.connectors.accounts.imapTlsLabel', { defaultValue: 'Require TLS' })}
                />
              </div>
            </div>
            <div className='flex justify-end gap-8px mt-4px'>
              <Button onClick={handleClose}>{t('ecosystem.common.cancel', { defaultValue: 'Cancel' })}</Button>
              <Button
                type='primary'
                icon={<Key size={14} />}
                loading={busy}
                data-testid='imap-submit-btn'
                onClick={() => void handleConnectImap()}
              >
                {t('ecosystem.connectors.accounts.saveImapBtn', { defaultValue: 'Save IMAP Account' })}
              </Button>
            </div>
          </div>
        )}

        {provider === 'instagram' && (
          <div className='flex flex-col gap-10px'>
            <Alert
              type='info'
              content={t('ecosystem.connectors.accounts.instagramHelp', {
                defaultValue:
                  'Connect an Instagram Business or Creator account via Meta Graph API (keyed per igUserId so multiple accounts coexist). For personal Instagram accounts, use Social Browser.',
              })}
            />
            <Radio.Group
              type='button'
              size='small'
              value={igAccountType}
              onChange={(v) => setIgAccountType(v as 'instagram_business' | 'instagram_creator')}
            >
              <Radio value='instagram_business'>
                {t('ecosystem.connectors.accounts.igBusiness', { defaultValue: 'Business' })}
              </Radio>
              <Radio value='instagram_creator'>
                {t('ecosystem.connectors.accounts.igCreator', { defaultValue: 'Creator' })}
              </Radio>
            </Radio.Group>
            <div className='grid grid-cols-1 sm:grid-cols-2 gap-10px'>
              <Input
                value={igUserId}
                disabled={Boolean(reauthAccount)}
                onChange={setIgUserId}
                placeholder={t('ecosystem.connectors.accounts.igUserIdPlaceholder', {
                  defaultValue: 'Instagram User ID (igUserId)',
                })}
                aria-label={t('ecosystem.connectors.accounts.igUserIdLabel', { defaultValue: 'Instagram User ID' })}
              />
              <Input
                value={igUsername}
                onChange={setIgUsername}
                placeholder={t('ecosystem.connectors.accounts.igUsernamePlaceholder', {
                  defaultValue: '@handle',
                })}
                aria-label={t('ecosystem.connectors.accounts.igUsernameLabel', { defaultValue: 'Instagram handle' })}
              />
            </div>
            <Input.Password
              value={igToken}
              onChange={setIgToken}
              prefix={<Key size={13} />}
              placeholder={t('ecosystem.connectors.accounts.igTokenPlaceholder', {
                defaultValue: 'Long-lived Meta Graph access token',
              })}
              aria-label={t('ecosystem.connectors.accounts.igTokenLabel', { defaultValue: 'Instagram access token' })}
              autoComplete='new-password'
            />
            <div className='flex justify-end gap-8px'>
              <Button onClick={handleClose}>{t('ecosystem.common.cancel', { defaultValue: 'Cancel' })}</Button>
              <Button type='primary' loading={busy} onClick={() => void handleConnectInstagram()}>
                {t('ecosystem.connectors.accounts.saveInstagramBtn', { defaultValue: 'Save Instagram Account' })}
              </Button>
            </div>
          </div>
        )}

        {provider === 'facebook_page' && (
          <div className='flex flex-col gap-10px'>
            <Alert
              type='info'
              content={t('ecosystem.connectors.accounts.facebookHelp', {
                defaultValue:
                  'Connect a Facebook Page via Meta Graph API v22 to ingest Page Messenger DMs and post comments read-only. For personal Facebook accounts, use Social Browser.',
              })}
            />
            <div className='grid grid-cols-1 sm:grid-cols-2 gap-10px'>
              <Input
                value={fbPageId}
                disabled={Boolean(reauthAccount)}
                onChange={setFbPageId}
                placeholder={t('ecosystem.connectors.accounts.fbPageIdPlaceholder', {
                  defaultValue: 'Facebook Page ID',
                })}
                aria-label={t('ecosystem.connectors.accounts.fbPageIdLabel', { defaultValue: 'Facebook Page ID' })}
              />
              <Input
                value={fbPageName}
                onChange={setFbPageName}
                placeholder={t('ecosystem.connectors.accounts.fbPageNamePlaceholder', {
                  defaultValue: 'Page Name',
                })}
                aria-label={t('ecosystem.connectors.accounts.fbPageNameLabel', { defaultValue: 'Facebook Page Name' })}
              />
            </div>
            <Input.Password
              value={fbToken}
              onChange={setFbToken}
              prefix={<Key size={13} />}
              placeholder={t('ecosystem.connectors.accounts.fbTokenPlaceholder', {
                defaultValue: 'Facebook Page access token',
              })}
              aria-label={t('ecosystem.connectors.accounts.fbTokenLabel', {
                defaultValue: 'Facebook Page access token',
              })}
              autoComplete='new-password'
            />
            <div className='flex justify-end gap-8px'>
              <Button onClick={handleClose}>{t('ecosystem.common.cancel', { defaultValue: 'Cancel' })}</Button>
              <Button type='primary' loading={busy} onClick={() => void handleConnectFacebookPage()}>
                {t('ecosystem.connectors.accounts.saveFacebookBtn', { defaultValue: 'Save Facebook Page' })}
              </Button>
            </div>
          </div>
        )}

        {provider === 'health' && (
          <div className='flex flex-col gap-10px'>
            <Radio.Group
              type='button'
              size='small'
              disabled={Boolean(reauthAccount)}
              value={healthProvider}
              onChange={(v) => setHealthProvider(v as 'health_connect' | 'fitbit' | 'oura')}
            >
              <Radio value='health_connect'>Health Connect</Radio>
              <Radio value='fitbit'>Fitbit</Radio>
              <Radio value='oura'>Oura</Radio>
            </Radio.Group>
            <Input
              value={healthLabel}
              onChange={setHealthLabel}
              prefix={<Heart size={13} />}
              placeholder={t('ecosystem.connectors.accounts.healthLabelPlaceholder', {
                defaultValue: 'Device or account label (optional)',
              })}
              aria-label={t('ecosystem.connectors.accounts.healthLabel', { defaultValue: 'Health account label' })}
            />
            {healthProvider === 'health_connect' ? (
              <Alert
                type='info'
                content={t('ecosystem.connectors.accounts.healthConnectHelp', {
                  defaultValue:
                    'Android Health Connect syncs via your paired mobile companion to /api/org-remote/companion/v1/health-connect.',
                })}
              />
            ) : (
              <Input.Password
                value={healthToken}
                onChange={setHealthToken}
                prefix={<Key size={13} />}
                placeholder={t('ecosystem.connectors.accounts.healthTokenPlaceholder', {
                  defaultValue: 'OAuth access token (stored encrypted in vault)',
                })}
                aria-label={t('ecosystem.connectors.accounts.healthTokenLabel', { defaultValue: 'Health OAuth token' })}
                autoComplete='new-password'
              />
            )}
            <div className='flex justify-end gap-8px'>
              {healthProvider === 'health_connect' && onOpenQrPairing && (
                <Button
                  type='outline'
                  onClick={() => {
                    handleClose();
                    onOpenQrPairing();
                  }}
                >
                  {t('ecosystem.connectors.pairDeviceQr', { defaultValue: 'Pair Device (QR)' })}
                </Button>
              )}
              <Button onClick={handleClose}>{t('ecosystem.common.cancel', { defaultValue: 'Cancel' })}</Button>
              <Button type='primary' loading={busy} onClick={() => void handleConnectHealth()}>
                {t('ecosystem.connectors.accounts.saveHealthBtn', { defaultValue: 'Save Health Source' })}
              </Button>
            </div>
          </div>
        )}

        {provider === 'social_browser' && (
          <div className='flex flex-col gap-12px'>
            <Alert
              type='info'
              content={t('ecosystem.connectors.accounts.socialBrowserHelp', {
                defaultValue:
                  'Personal WhatsApp, Instagram, Facebook, and Messenger accounts connect safely inside the built-in Social Browser as isolated web_notification_mirror sessions (read-only by default).',
              })}
            />
            <div className='flex justify-end gap-8px'>
              <Button onClick={handleClose}>{t('ecosystem.common.cancel', { defaultValue: 'Cancel' })}</Button>
              <Button
                type='primary'
                icon={<Browser size={14} />}
                onClick={() => {
                  handleClose();
                  if (onOpenSocialBrowser) {
                    onOpenSocialBrowser();
                  } else if (typeof window !== 'undefined') {
                    window.location.hash = '/social-browser';
                  }
                }}
              >
                {t('ecosystem.connectors.accounts.openSocialBrowserBtn', { defaultValue: 'Open Social Browser' })}
              </Button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};
