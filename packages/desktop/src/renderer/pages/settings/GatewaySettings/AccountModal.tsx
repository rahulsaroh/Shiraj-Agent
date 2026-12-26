/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import { parseApiKeys } from '@/common/utils/protocolDetector';
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Form, Input, Message, Modal, Select, Tag } from '@arco-design/web-react';
import { EditableNumberInput } from '@/renderer/components/settings/EditableNumberInput';
import {
  GATEWAY_PLATFORM_OPTIONS,
  type GatewayAccount,
  type GatewayOAuthMetadata,
  type GatewayOAuthProvider,
  type GatewayPlatform,
} from './types';

type OAuthLoginResult = {
  success: boolean;
  email?: string;
  name?: string;
  accountId?: string;
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
  models?: string[];
  error?: string;
};

type OAuthPlatformConfig = {
  provider: GatewayOAuthProvider;
  providerLabel: string;
  accountPrefix: string;
  titleKey:
    | 'settings.gatewayOAuth.googleTitle'
    | 'settings.gatewayOAuth.openaiTitle'
    | 'settings.gatewayOAuth.claudeTitle'
    | 'settings.gatewayOAuth.kiloTitle'
    | 'settings.gatewayOAuth.copilotTitle';
  descKey:
    | 'settings.gatewayOAuth.googleDesc'
    | 'settings.gatewayOAuth.openaiDesc'
    | 'settings.gatewayOAuth.claudeDesc'
    | 'settings.gatewayOAuth.kiloDesc'
    | 'settings.gatewayOAuth.copilotDesc';
  buttonKey:
    | 'settings.gatewayOAuth.googleButton'
    | 'settings.gatewayOAuth.openaiButton'
    | 'settings.gatewayOAuth.claudeButton'
    | 'settings.gatewayOAuth.kiloButton'
    | 'settings.gatewayOAuth.copilotButton';
  defaultModels: string[];
  invokeLogin: () => Promise<OAuthLoginResult> | undefined;
};

const OAUTH_PLATFORM_CONFIG: Partial<Record<GatewayPlatform, OAuthPlatformConfig>> = {
  gemini: {
    provider: 'google',
    providerLabel: 'Google',
    accountPrefix: 'Google Account',
    titleKey: 'settings.gatewayOAuth.googleTitle',
    descKey: 'settings.gatewayOAuth.googleDesc',
    buttonKey: 'settings.gatewayOAuth.googleButton',
    defaultModels: [
      'gemini-2.5-pro',
      'gemini-2.5-flash',
      'antigravity/claude-sonnet-4-6',
      'antigravity/gemini-3.8-flash-tiered',
    ],
    invokeLogin: () => window.electronAPI?.gatewayGoogleOAuthLogin?.(),
  },
  openai: {
    provider: 'openai',
    providerLabel: 'ChatGPT',
    accountPrefix: 'ChatGPT Account',
    titleKey: 'settings.gatewayOAuth.openaiTitle',
    descKey: 'settings.gatewayOAuth.openaiDesc',
    buttonKey: 'settings.gatewayOAuth.openaiButton',
    defaultModels: ['gpt-4o', 'gpt-4o-mini', 'o1', 'o3-mini', 'gpt-5'],
    invokeLogin: () => window.electronAPI?.gatewayOpenAIOAuthLogin?.(),
  },
  anthropic: {
    provider: 'anthropic',
    providerLabel: 'Claude',
    accountPrefix: 'Claude Account',
    titleKey: 'settings.gatewayOAuth.claudeTitle',
    descKey: 'settings.gatewayOAuth.claudeDesc',
    buttonKey: 'settings.gatewayOAuth.claudeButton',
    defaultModels: ['claude-sonnet-4-5', 'claude-3-7-sonnet', 'claude-3-5-sonnet', 'claude-3-5-haiku'],
    invokeLogin: () => window.electronAPI?.gatewayClaudeOAuthLogin?.(),
  },
  kilocode: {
    provider: 'kilocode',
    providerLabel: 'Kilo Code',
    accountPrefix: 'Kilo Code Account',
    titleKey: 'settings.gatewayOAuth.kiloTitle',
    descKey: 'settings.gatewayOAuth.kiloDesc',
    buttonKey: 'settings.gatewayOAuth.kiloButton',
    defaultModels: [
      'kilo/auto-free',
      'deepseek/deepseek-r1:free',
      'qwen/qwen3-coder:free',
      'minimax/minimax-m2.1:free',
    ],
    invokeLogin: () => window.electronAPI?.gatewayKiloOAuthLogin?.(),
  },
  github_copilot: {
    provider: 'github_copilot',
    providerLabel: 'GitHub Copilot',
    accountPrefix: 'GitHub Copilot',
    titleKey: 'settings.gatewayOAuth.copilotTitle',
    descKey: 'settings.gatewayOAuth.copilotDesc',
    buttonKey: 'settings.gatewayOAuth.copilotButton',
    defaultModels: ['gpt-4o', 'gpt-4.1', 'claude-3.5-sonnet', 'claude-3.7-sonnet', 'o3-mini'],
    invokeLogin: () => window.electronAPI?.gatewayCopilotOAuthLogin?.(),
  },
};

type AccountModalProps = {
  visible: boolean;
  account?: GatewayAccount | null;
  initialPlatform?: GatewayPlatform;
  onClose: () => void;
  onSave: (account: GatewayAccount) => void | Promise<void>;
};

export const AccountModal: React.FC<AccountModalProps> = ({ visible, account, initialPlatform, onClose, onSave }) => {
  const { t } = useTranslation();
  const [form] = Form.useForm();
  const [fetchingModels, setFetchingModels] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [oauthLoggingIn, setOauthLoggingIn] = useState(false);
  const [oauthConnectedEmail, setOauthConnectedEmail] = useState<string | null>(null);
  const [oauthMetadata, setOauthMetadata] = useState<GatewayOAuthMetadata | undefined>(undefined);

  const platformValue = Form.useWatch('platform', form) as GatewayPlatform | undefined;
  const currentFormModels = Form.useWatch('models', form);

  useEffect(() => {
    if (visible) {
      if (account) {
        form.setFieldsValue({
          name: account.name,
          platform: account.platform,
          baseUrl: account.baseUrl,
          apiKey: account.apiKey,
          models: account.models,
          requestsPerMinute: account.quotaLimit?.requestsPerMinute,
          tokensPerMinute: account.quotaLimit?.tokensPerMinute,
        });
        if (account.oauth?.email) {
          setOauthConnectedEmail(account.oauth.email);
          setOauthMetadata(account.oauth);
        } else if (account.name.includes('@')) {
          const match = account.name.match(/[\w.-]+@[\w.-]+\.\w+/);
          setOauthConnectedEmail(match ? match[0] : null);
          setOauthMetadata(account.oauth);
        } else {
          setOauthConnectedEmail(null);
          setOauthMetadata(account.oauth);
        }
      } else {
        const targetPlat = initialPlatform || 'gemini';
        const preset = GATEWAY_PLATFORM_OPTIONS.find((p) => p.value === targetPlat) || GATEWAY_PLATFORM_OPTIONS[0];
        form.setFieldsValue({
          name: preset.label,
          platform: preset.value,
          baseUrl: preset.defaultUrl,
          apiKey: '',
          models: preset.defaultModels,
          requestsPerMinute: undefined,
          tokensPerMinute: undefined,
        });
        setOauthConnectedEmail(null);
        setOauthMetadata(undefined);
      }
    }
  }, [visible, account, initialPlatform, form]);

  const handlePlatformChange = (platform: GatewayPlatform) => {
    const preset = GATEWAY_PLATFORM_OPTIONS.find((p) => p.value === platform);
    if (preset) {
      form.setFieldValue('baseUrl', preset.defaultUrl);
      if (!account) {
        form.setFieldValue('models', preset.defaultModels);
        if (!form.getFieldValue('name')) {
          form.setFieldValue('name', preset.label);
        }
        setOauthConnectedEmail(null);
        setOauthMetadata(undefined);
      }
    }
  };

  const oauthConfig = platformValue ? OAUTH_PLATFORM_CONFIG[platformValue] : undefined;

  const handleDirectOAuthLogin = async () => {
    if (!oauthConfig) return;
    const loginPromise = oauthConfig.invokeLogin();
    if (!loginPromise) {
      Message.warning(t('settings.gatewayOAuth.desktopOnly'));
      return;
    }
    setOauthLoggingIn(true);
    try {
      Message.info(t('settings.gatewayOAuth.openingBrowser', { provider: oauthConfig.providerLabel }));
      const res = await loginPromise;
      if (res.success && res.accessToken) {
        const label = res.email || res.name || oauthConfig.accountPrefix;
        setOauthConnectedEmail(label);
        setOauthMetadata({
          provider: oauthConfig.provider,
          refreshToken: res.refreshToken,
          expiresAt: res.expiresAt,
          email: res.email,
          accountId: res.accountId,
        });
        form.setFieldValue('name', `${oauthConfig.accountPrefix} (${label})`);
        form.setFieldValue('apiKey', res.accessToken);
        if (res.models && res.models.length > 0) {
          setFetchedModels(res.models);
          form.setFieldValue('models', res.models);
        } else {
          const currentModels = form.getFieldValue('models') || [];
          if (!currentModels || currentModels.length === 0 || currentModels[0] === 'default') {
            form.setFieldValue('models', oauthConfig.defaultModels);
          }
        }
        Message.success(
          t('settings.gatewayOAuth.connectSuccess', {
            provider: oauthConfig.providerLabel,
            account: label,
          })
        );
      } else {
        Message.error(res.error || t('settings.gatewayOAuth.connectFailed', { provider: oauthConfig.providerLabel }));
      }
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      Message.error(t('settings.gatewayOAuth.loginError', { error: errorMsg }));
    } finally {
      setOauthLoggingIn(false);
    }
  };

  const handleFetchModels = async () => {
    const baseUrl = form.getFieldValue('baseUrl') || '';
    if (!baseUrl) {
      Message.warning('Please enter a Base URL first');
      return;
    }
    const rawApiKey = form.getFieldValue('apiKey') || '';
    const platform = form.getFieldValue('platform');
    const fetchModelsIpc = window.electronAPI?.gatewayFetchModels;
    setFetchingModels(true);
    try {
      let modelIds: string[] | undefined;
      if (fetchModelsIpc) {
        const res = await fetchModelsIpc({
          baseUrl,
          apiKey: rawApiKey,
          platform,
          isOAuth: Boolean(oauthMetadata),
        });
        if (!res.success || !Array.isArray(res.models)) {
          throw new Error(res.error || 'Check URL and token');
        }
        modelIds = res.models;
      } else {
        // Fallback via local backend (/api/providers/fetch-models) when preload hasn't
        // reloaded yet or when running in web mode — avoids renderer CSP/CORS blocks.
        const keys = [...new Set(parseApiKeys(rawApiKey))];
        let lastError: unknown;
        for (const apiKey of keys.length ? keys : ['']) {
          try {
            // oxlint-disable-next-line eslint/no-await-in-loop
            const res = await ipcBridge.mode.fetchModelList.invoke({
              platform: platform || 'custom',
              base_url: baseUrl.trim(),
              api_key: apiKey,
              try_fix: true,
            });
            modelIds = res.models
              .map((m) => (typeof m === 'string' ? m : m.id || m.name || ''))
              .filter(Boolean)
              .toSorted((a, b) => {
                const aAg = a.startsWith('antigravity/') || a.startsWith('claude');
                const bAg = b.startsWith('antigravity/') || b.startsWith('claude');
                if (aAg && !bAg) return -1;
                if (!aAg && bAg) return 1;
                return a.localeCompare(b);
              });
            lastError = undefined;
            break;
          } catch (err) {
            lastError = err;
          }
        }
        if (lastError) {
          throw lastError;
        }
      }
      if (modelIds) {
        setFetchedModels(modelIds);
        const current = form.getFieldValue('models');
        if (!current || (Array.isArray(current) && current.length === 0)) {
          form.setFieldValue('models', modelIds.slice(0, 5));
        }
        Message.success(`Loaded ${modelIds.length} models successfully!`);
        return;
      }
      throw new Error('Check URL and token');
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      Message.error(`Failed to fetch models: ${errorMsg || 'Check URL and token'}`);
    } finally {
      setFetchingModels(false);
    }
  };

  const handleOk = async () => {
    setSaving(true);
    try {
      const values = await form.validate();
      const apiKey = oauthMetadata
        ? (values.apiKey || '').trim()
        : [...new Set(parseApiKeys(values.apiKey || ''))].join('\n');
      const credentialsChanged = account?.apiKey !== apiKey;
      const updated: GatewayAccount = {
        id: account ? account.id : `acc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: values.name.trim(),
        platform: values.platform,
        baseUrl: values.baseUrl.trim(),
        apiKey,
        authType: oauthMetadata ? 'oauth' : 'apiKey',
        oauth: oauthMetadata,
        models: Array.isArray(values.models) ? values.models : [values.models],
        enabled: account ? account.enabled : true,
        quotaLimit: {
          requestsPerMinute: values.requestsPerMinute,
          tokensPerMinute: values.tokensPerMinute,
        },
        quotaRemaining: credentialsChanged ? undefined : account?.quotaRemaining,
        status: credentialsChanged && account?.status === 'rate_limited' ? 'active' : (account?.status ?? 'active'),
        cooldownUntil: credentialsChanged ? undefined : account?.cooldownUntil,
      };
      await onSave(updated);
      onClose();
    } catch (err) {
      console.warn('[AccountModal] Validation failed:', err);
    } finally {
      setSaving(false);
    }
  };

  const currentPreset = GATEWAY_PLATFORM_OPTIONS.find((p) => p.value === platformValue);
  const modelsList = Array.isArray(currentFormModels)
    ? currentFormModels
    : currentFormModels
      ? [currentFormModels]
      : [];
  const allModelOptions = Array.from(
    new Set([...fetchedModels, ...(currentPreset?.defaultModels || []), ...modelsList])
  ).filter(Boolean);

  return (
    <Modal
      title={account ? 'Edit Provider Account' : 'Connect New Account'}
      visible={visible}
      onOk={handleOk}
      confirmLoading={saving}
      onCancel={onClose}
      okText='Save Account'
      cancelText='Cancel'
      autoFocus={false}
      focusLock={true}
    >
      <Form form={form} layout='vertical'>
        <Form.Item
          label='Account Label'
          field='name'
          rules={[{ required: true, message: 'Please enter a name for this account' }]}
        >
          <Input placeholder='e.g., Google Account (Personal), Work Claude, DeepSeek Backup' />
        </Form.Item>

        <Form.Item label='Platform' field='platform' rules={[{ required: true }]}>
          <Select onChange={handlePlatformChange}>
            {GATEWAY_PLATFORM_OPTIONS.map((opt) => (
              <Select.Option key={opt.value} value={opt.value}>
                {opt.label}
              </Select.Option>
            ))}
          </Select>
        </Form.Item>

        <Form.Item label='Base URL' field='baseUrl' rules={[{ required: true }]}>
          <Input placeholder='API Base URL' />
        </Form.Item>

        {/* Direct Browser OAuth Sign-In (Google Gemini, ChatGPT / OpenAI, Claude) */}
        {oauthConfig && (
          <div className='mb-16px p-14px rounded-10px border border-border-2 bg-fill-2 flex flex-col gap-10px'>
            <div className='flex items-center justify-between'>
              <div className='text-13px font-600 text-t-primary flex items-center gap-6px'>
                <span>{t(oauthConfig.titleKey)}</span>
              </div>
              {oauthConnectedEmail ? (
                <Tag color='green' size='small'>
                  ✓ {t('settings.gatewayOAuth.connected')}
                </Tag>
              ) : (
                <Tag color='arcoblue' size='small'>
                  {t('settings.gatewayOAuth.noApiKeyRequired')}
                </Tag>
              )}
            </div>
            <div className='text-12px text-t-secondary leading-18px'>{t(oauthConfig.descKey)}</div>

            {oauthConnectedEmail ? (
              <div className='flex items-center justify-between bg-fill-3 p-10px rounded-6px border border-success/30'>
                <div className='flex items-center gap-8px'>
                  <span className='text-success font-bold'>✓</span>
                  <span className='text-12px font-500 text-t-primary'>{oauthConnectedEmail}</span>
                </div>
                <Button
                  size='mini'
                  type='text'
                  status='danger'
                  onClick={() => {
                    setOauthConnectedEmail(null);
                    setOauthMetadata(undefined);
                    form.setFieldValue('apiKey', '');
                  }}
                >
                  {t('settings.gatewayOAuth.disconnect')}
                </Button>
              </div>
            ) : (
              <Button
                type='primary'
                loading={oauthLoggingIn}
                className='flex items-center justify-center gap-8px w-full font-500 bg-primary'
                onClick={handleDirectOAuthLogin}
              >
                {oauthLoggingIn
                  ? t('settings.gatewayOAuth.waitingBrowser', { provider: oauthConfig.providerLabel })
                  : t(oauthConfig.buttonKey)}
              </Button>
            )}
          </div>
        )}

        <Form.Item label={t('settings.apiKey')} field='apiKey' extra={t('settings.gatewayMultiApiKeyTip')}>
          <Input.TextArea rows={4} placeholder={t('settings.apiKeyPlaceholder')} />
        </Form.Item>

        <div className='flex items-center justify-between mb-4px'>
          <span className='arco-form-label-item'>
            <span className='arco-form-label-item-required'>*</span> Available Models
          </span>
          <Button size='mini' type='text' loading={fetchingModels} onClick={handleFetchModels} className='text-primary'>
            Fetch Models from Provider
          </Button>
        </div>
        <Form.Item field='models' rules={[{ required: true, message: 'At least one model is required' }]}>
          <Select mode='tags' placeholder='Type model name or select from fetched list' allowClear>
            {allModelOptions.map((m) => (
              <Select.Option key={m} value={m}>
                {m}
              </Select.Option>
            ))}
          </Select>
        </Form.Item>

        <div className='grid grid-cols-2 gap-12px'>
          <Form.Item label='RPM Limit (optional)' field='requestsPerMinute'>
            <EditableNumberInput placeholder='e.g. 15' min={1} precision={0} allowEmpty allowZero={false} />
          </Form.Item>
          <Form.Item label='TPM Limit (optional)' field='tokensPerMinute'>
            <EditableNumberInput placeholder='e.g. 1000000' min={1000} precision={0} allowEmpty allowZero={false} />
          </Form.Item>
        </div>
      </Form>
    </Modal>
  );
};
