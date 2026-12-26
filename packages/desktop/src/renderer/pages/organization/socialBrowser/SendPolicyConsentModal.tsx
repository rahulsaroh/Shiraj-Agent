/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Divider,
  Input,
  Message,
  Modal,
  Radio,
  Space,
  Switch,
  Tag,
} from '@arco-design/web-react';
import { Caution, Shield } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import {
  DEFAULT_STOCK_REPLY_TEMPLATE,
  type SocialAccount,
  type SocialAutoStockClass,
  type SocialSendMode,
} from '@/common/socialBrowser';

export type SendPolicyConsentModalProps = {
  visible: boolean;
  account: SocialAccount | null;
  onCancel: () => void;
  onRecordConsent: (accountId: string, accepted: boolean) => Promise<void>;
  onUpdatePolicy: (params: {
    accountId: string;
    sendMode: SocialSendMode;
    autoStockEnabled: boolean;
    template: string;
    allowedClasses: SocialAutoStockClass[];
    whitelistedContacts: string[];
  }) => Promise<void>;
  onToggleKillSwitch: (accountId: string, active: boolean) => Promise<void>;
};

export const SendPolicyConsentModal: React.FC<SendPolicyConsentModalProps> = ({
  visible,
  account,
  onCancel,
  onRecordConsent,
  onUpdatePolicy,
  onToggleKillSwitch,
}) => {
  const { t } = useTranslation();
  const [messageApi, messageContextHolder] = Message.useMessage();
  const [consentChecked, setConsentChecked] = useState<boolean>(false);
  const [sendMode, setSendMode] = useState<SocialSendMode>('prefill_only');
  const [autoStockEnabled, setAutoStockEnabled] = useState<boolean>(false);
  const [template, setTemplate] = useState<string>(DEFAULT_STOCK_REPLY_TEMPLATE);
  const [allowedClasses, setAllowedClasses] = useState<SocialAutoStockClass[]>(['noise', 'low_value']);
  const [whitelistText, setWhitelistText] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);

  useEffect(() => {
    if (!account) return;
    setConsentChecked(account.banRiskConsent.accepted);
    setSendMode(account.sendMode);
    setAutoStockEnabled(account.autoStockReply.enabled);
    setTemplate(account.autoStockReply.template || DEFAULT_STOCK_REPLY_TEMPLATE);
    setAllowedClasses(account.autoStockReply.allowedClasses);
    setWhitelistText(account.autoStockReply.whitelistedContacts.join(', '));
  }, [account, visible]);

  if (!account) return <>{messageContextHolder}</>;

  const hasConsent = account.banRiskConsent.accepted || consentChecked;

  const handleSave = async (): Promise<void> => {
    if (sendMode !== 'prefill_only' && !hasConsent) {
      messageApi.warning?.(
        t('socialBrowser.consentRequiredError', {
          defaultValue: 'Please accept the one-time ban-risk consent first.',
        })
      );
      return;
    }

    setSaving(true);
    try {
      if (!account.banRiskConsent.accepted && consentChecked) {
        await onRecordConsent(account.id, true);
      }
      const whitelistedContacts = whitelistText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      await onUpdatePolicy({
        accountId: account.id,
        sendMode,
        autoStockEnabled: sendMode === 'approved_and_auto_stock' && autoStockEnabled,
        template: template.trim() || DEFAULT_STOCK_REPLY_TEMPLATE,
        allowedClasses,
        whitelistedContacts,
      });
      onCancel();
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {messageContextHolder}
      <Modal
        visible={visible}
        style={{ width: 560 }}
        title={
          <span className='inline-flex items-center gap-8px text-t-primary'>
            <Shield size={16} />
            {t('socialBrowser.consentModalTitle', { defaultValue: 'Send Policy & Ban-Risk Consent' })} — {account.label}
          </span>
        }
        confirmLoading={saving}
        okText={t('socialBrowser.save', { defaultValue: 'Save' })}
        cancelText={t('socialBrowser.cancel', { defaultValue: 'Cancel' })}
        onOk={() => void handleSave()}
        onCancel={onCancel}
        unmountOnExit
      >
        <div className='flex flex-col gap-14px' data-testid='social-send-policy-modal'>
          <Alert
            type='warning'
            icon={<Caution size={16} />}
            title={t('socialBrowser.consentAlertTitle', { defaultValue: 'Platform Terms & Account Ban Risk' })}
            content={t('socialBrowser.consentAlertDesc', {
              defaultValue:
                'Sending messages through WhatsApp Web, Instagram, Facebook, or Messenger from personal accounts may violate platform Terms of Service and can lead to checkpoints or account restriction. AionUi never uses stealth or CAPTCHA bypass and stops immediately if a login wall or checkpoint appears.',
            })}
          />

          {account.banRiskConsent.accepted ? (
            <div className='flex items-center justify-between p-10px rounded-6px bg-fill-2 border border-b-light'>
              <Tag color='green' size='small'>
                {t('socialBrowser.consentAcceptedAt', {
                  version: account.banRiskConsent.version ?? 'v1',
                  defaultValue: `Consent recorded (${account.banRiskConsent.version ?? 'v1'})`,
                })}
              </Tag>
              <Button
                size='mini'
                status='danger'
                type='text'
                onClick={() => void onRecordConsent(account.id, false)}
                data-testid='social-revoke-consent-btn'
              >
                {t('socialBrowser.revokeConsent', { defaultValue: 'Revoke Consent (Back to Safe Prefill)' })}
              </Button>
            </div>
          ) : (
            <Checkbox
              checked={consentChecked}
              onChange={(checked) => setConsentChecked(Boolean(checked))}
              data-testid='social-consent-checkbox'
            >
              <span className='text-12px text-t-primary'>
                {t('socialBrowser.consentCheckbox', {
                  defaultValue:
                    'I understand the Meta/WhatsApp ban risk and want to unlock guarded sending options for this account.',
                })}
              </span>
            </Checkbox>
          )}

          <div className='flex flex-col gap-6px'>
            <span className='text-12px font-600 text-t-primary'>
              {t('socialBrowser.sendModeLabel', { defaultValue: 'Reply Mode for This Account' })}
            </span>
            <Radio.Group
              direction='vertical'
              value={sendMode}
              onChange={(v) => setSendMode(v as SocialSendMode)}
              data-testid='social-send-mode-group'
            >
              <Radio value='prefill_only'>
                <span className='text-12px'>
                  {t('socialBrowser.sendModePrefillDesc', {
                    defaultValue:
                      'Safe Prefill Only (Default) — opens chat and fills draft text; you press Send manually.',
                  })}
                </span>
              </Radio>
              <Radio value='approved_send' disabled={!hasConsent}>
                <span className='text-12px'>
                  {t('socialBrowser.sendModeApprovedDesc', {
                    defaultValue:
                      'Approved Send — after you approve a message, verifies recipient title, types, and clicks Send.',
                  })}
                </span>
              </Radio>
              <Radio value='approved_and_auto_stock' disabled={!hasConsent}>
                <span className='text-12px'>
                  {t('socialBrowser.sendModeAutoStockDesc', {
                    defaultValue:
                      'Approved Send + Auto Stock Replies (Low-Value Only) — also auto-replies with your template on noise/low-value messages.',
                  })}
                </span>
              </Radio>
            </Radio.Group>
          </div>

          {sendMode === 'approved_and_auto_stock' && hasConsent && (
            <div className='flex flex-col gap-10px p-12px rounded-8px bg-fill-1 border border-b-light'>
              <div className='flex items-center justify-between'>
                <span className='text-12px font-600 text-t-primary'>
                  {t('socialBrowser.autoStockSection', { defaultValue: 'Auto Stock Replies (Off by Default)' })}
                </span>
                <Switch
                  size='small'
                  checked={autoStockEnabled}
                  onChange={setAutoStockEnabled}
                  data-testid='social-auto-stock-toggle'
                />
              </div>

              <div className='flex flex-col gap-4px'>
                <span className='text-12px text-t-secondary'>
                  {t('socialBrowser.autoStockTemplateLabel', { defaultValue: 'Stock Reply Template' })}
                </span>
                <Input.TextArea
                  value={template}
                  onChange={setTemplate}
                  maxLength={500}
                  autoSize={{ minRows: 2, maxRows: 4 }}
                />
              </div>

              <div className='flex flex-col gap-4px'>
                <span className='text-12px text-t-secondary'>
                  {t('socialBrowser.autoStockClassesLabel', {
                    defaultValue: 'Allowed Triage Classes (Never urgent or needs_reply)',
                  })}
                </span>
                <Checkbox.Group
                  value={allowedClasses}
                  onChange={(vals) => setAllowedClasses(vals as SocialAutoStockClass[])}
                >
                  <Space>
                    <Checkbox value='noise'>{t('socialBrowser.classNoise', { defaultValue: 'Noise' })}</Checkbox>
                    <Checkbox value='low_value'>
                      {t('socialBrowser.classLowValue', { defaultValue: 'Low Value' })}
                    </Checkbox>
                  </Space>
                </Checkbox.Group>
              </div>

              <div className='flex flex-col gap-4px'>
                <span className='text-12px text-t-secondary'>
                  {t('socialBrowser.autoStockWhitelistLabel', {
                    defaultValue: 'Whitelisted Contacts (comma-separated, optional)',
                  })}
                </span>
                <Input
                  value={whitelistText}
                  onChange={setWhitelistText}
                  placeholder={t('socialBrowser.autoStockWhitelistPlaceholder', {
                    defaultValue: 'Alex, Mom, +15551234567',
                  })}
                />
              </div>

              <Alert
                type='info'
                content={t('socialBrowser.autoStockGuardrailsNote', {
                  defaultValue:
                    'Guardrails: max 1 auto-reply per contact / 24h, max 10 sends / account / hour, never replies to auto-replies, group chats, unknown/unsaved numbers (unless whitelisted), OTP, bank/payment, or legal messages. Auto-trips after 3 failures.',
                })}
              />
            </div>
          )}

          <Divider style={{ margin: '4px 0' }} />

          <div className='flex items-center justify-between'>
            <span className='text-12px text-t-secondary'>
              {account.sendKillSwitch
                ? t('socialBrowser.killSwitchActive', { defaultValue: 'Sending Paused' })
                : t('socialBrowser.tripKillSwitch', { defaultValue: 'Pause Sending' })}
            </span>
            <Button
              size='small'
              status={account.sendKillSwitch ? 'success' : 'danger'}
              type='secondary'
              onClick={() => void onToggleKillSwitch(account.id, !account.sendKillSwitch)}
              data-testid='social-kill-switch-btn'
            >
              {account.sendKillSwitch
                ? t('socialBrowser.resetKillSwitch', { defaultValue: 'Reset Kill Switch' })
                : t('socialBrowser.tripKillSwitch', { defaultValue: 'Pause Sending' })}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
};
