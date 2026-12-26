/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Input, Modal, Radio } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { SocialProvider } from '@/common/socialBrowser';

export type AddAccountModalProps = {
  visible: boolean;
  onCancel: () => void;
  onSubmit: (provider: SocialProvider, label: string) => Promise<void> | void;
};

const PROVIDERS: readonly SocialProvider[] = ['whatsapp', 'instagram', 'facebook', 'messenger'];

export const AddAccountModal: React.FC<AddAccountModalProps> = ({ visible, onCancel, onSubmit }) => {
  const { t } = useTranslation();
  const [provider, setProvider] = useState<SocialProvider>('whatsapp');
  const [label, setLabel] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);

  const getProviderLabel = (p: SocialProvider): string => {
    switch (p) {
      case 'whatsapp':
        return t('socialBrowser.providerWhatsapp', { defaultValue: 'WhatsApp Web' });
      case 'instagram':
        return t('socialBrowser.providerInstagram', { defaultValue: 'Instagram' });
      case 'facebook':
        return t('socialBrowser.providerFacebook', { defaultValue: 'Facebook' });
      case 'messenger':
        return t('socialBrowser.providerMessenger', { defaultValue: 'Messenger' });
    }
  };

  const handleOk = async (): Promise<void> => {
    setSubmitting(true);
    try {
      await onSubmit(provider, label.trim() || getProviderLabel(provider));
      setLabel('');
      onCancel();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      visible={visible}
      title={t('socialBrowser.addAccountTitle', { defaultValue: 'Connect Social Account' })}
      confirmLoading={submitting}
      okText={t('socialBrowser.addAccount', { defaultValue: 'Add Account' })}
      cancelText={t('socialBrowser.cancel', { defaultValue: 'Cancel' })}
      onOk={() => void handleOk()}
      onCancel={onCancel}
      unmountOnExit
    >
      <div className='flex flex-col gap-16px'>
        <div className='flex flex-col gap-6px'>
          <span className='text-12px font-500 text-t-secondary'>
            {t('socialBrowser.providerLabel', { defaultValue: 'Platform' })}
          </span>
          <Radio.Group
            type='button'
            value={provider}
            onChange={(val) => setProvider(val as SocialProvider)}
            data-testid='social-provider-selector'
          >
            {PROVIDERS.map((p) => (
              <Radio key={p} value={p}>
                {getProviderLabel(p)}
              </Radio>
            ))}
          </Radio.Group>
        </div>

        <div className='flex flex-col gap-6px'>
          <span className='text-12px font-500 text-t-secondary'>
            {t('socialBrowser.accountLabel', { defaultValue: 'Account Label' })}
          </span>
          <Input
            value={label}
            onChange={setLabel}
            maxLength={80}
            placeholder={t('socialBrowser.accountLabelPlaceholder', {
              defaultValue: 'e.g. Personal WhatsApp, IG @brand_a',
            })}
            data-testid='social-account-label-input'
          />
        </div>
      </div>
    </Modal>
  );
};
