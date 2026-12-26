/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Alert, Button, Checkbox, Input, Message, Select, Tag } from '@arco-design/web-react';
import { Browser, CheckOne, Delete, Github, Key, LinkCloud, Plug, Robot, VideoTwo } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type {
  ConnectorCredentialSummary,
  GoogleWorkspaceServiceId,
  OnboardingLiveConnections,
  OnboardingStepId,
} from '@/common/ecosystem';
import type { GatewayAccount, GatewayOAuthProvider, GatewayPlatform } from '@/common/types/gateway/gatewayTypes';
import { CURATED_MCP_REGISTRY } from '@renderer/pages/settings/ToolsSettings/McpRegistryModal';
import styles from './OnboardingChat.module.css';

export type OnboardingAccountActionsProps = {
  stepId: OnboardingStepId;
  liveConnections: OnboardingLiveConnections;
  onConnectedSummary: (summaryText: string) => void;
  onRefreshSnapshot: () => Promise<unknown>;
};

const PROVIDER_PRESETS: Array<{
  value: GatewayPlatform;
  label: string;
  baseUrl: string;
  defaultModel: string;
}> = [
  { value: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', defaultModel: 'gpt-4o-mini' },
  { value: 'anthropic', label: 'Anthropic', baseUrl: 'https://api.anthropic.com', defaultModel: 'claude-3-5-sonnet' },
  {
    value: 'gemini',
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
    defaultModel: 'gemini-2.5-flash',
  },
  {
    value: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini',
  },
  { value: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', defaultModel: 'deepseek-chat' },
  { value: 'custom', label: 'Custom OpenAI-Compatible', baseUrl: '', defaultModel: 'default' },
];

type OAuthOption = {
  id: GatewayOAuthProvider;
  platform: GatewayPlatform;
  label: string;
  baseUrl: string;
  defaultModels: string[];
  invoke: () =>
    | Promise<{
        success: boolean;
        email?: string;
        name?: string;
        accountId?: string;
        accessToken?: string;
        refreshToken?: string;
        expiresAt?: number;
        models?: string[];
        error?: string;
      }>
    | undefined;
};

const OAUTH_PROVIDERS: OAuthOption[] = [
  {
    id: 'google',
    platform: 'gemini',
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
    defaultModels: ['gemini-2.5-pro', 'gemini-2.5-flash'],
    invoke: () => window.electronAPI?.gatewayGoogleOAuthLogin?.(),
  },
  {
    id: 'openai',
    platform: 'openai',
    label: 'ChatGPT / OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModels: ['gpt-4o', 'gpt-4o-mini'],
    invoke: () => window.electronAPI?.gatewayOpenAIOAuthLogin?.(),
  },
  {
    id: 'anthropic',
    platform: 'anthropic',
    label: 'Claude',
    baseUrl: 'https://api.anthropic.com',
    defaultModels: ['claude-sonnet-4-5', 'claude-3-5-haiku'],
    invoke: () => window.electronAPI?.gatewayClaudeOAuthLogin?.(),
  },
  {
    id: 'kilocode',
    platform: 'kilocode',
    label: 'Kilo Code',
    baseUrl: 'https://api.kilo.ai/api/gateway',
    defaultModels: ['kilo/auto-free'],
    invoke: () => window.electronAPI?.gatewayKiloOAuthLogin?.(),
  },
  {
    id: 'github_copilot',
    platform: 'github_copilot',
    label: 'GitHub Copilot',
    baseUrl: 'https://api.githubcopilot.com',
    defaultModels: ['gpt-4o', 'gpt-4.1'],
    invoke: () => window.electronAPI?.gatewayCopilotOAuthLogin?.(),
  },
];

const STARTER_MCP_IDS = new Set(['filesystem', 'fetch', 'sequential-thinking', 'memory', 'context7', 'github']);

export const OnboardingAccountActions: React.FC<OnboardingAccountActionsProps> = ({
  stepId,
  liveConnections,
  onConnectedSummary,
  onRefreshSnapshot,
}) => {
  const { t } = useTranslation();
  const [messageApi, messageContextHolder] = Message.useMessage();

  // Model provider state (transient — secret cleared immediately after save/unmount)
  const [providerCount, setProviderCount] = useState<number>(0);
  const [providerPlatform, setProviderPlatform] = useState<GatewayPlatform>('openai');
  const [providerBaseUrl, setProviderBaseUrl] = useState<string>(PROVIDER_PRESETS[0].baseUrl);
  const [providerApiKey, setProviderApiKey] = useState<string>('');
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [providerBusy, setProviderBusy] = useState<boolean>(false);
  const [oauthBusyId, setOauthBusyId] = useState<string | null>(null);

  // MCP servers state
  const [selectedMcpIds, setSelectedMcpIds] = useState<string[]>(['filesystem', 'fetch', 'context7']);
  const [mcpBusy, setMcpBusy] = useState<boolean>(false);
  const [installedMcpNames, setInstalledMcpNames] = useState<string[]>([]);

  // Google Workspace state
  const [googleServices, setGoogleServices] = useState<GoogleWorkspaceServiceId[]>(['gmail', 'calendar', 'drive']);
  const [googleBusy, setGoogleBusy] = useState<boolean>(false);

  // GitHub vault state (transient secret)
  const [githubLabel, setGithubLabel] = useState<string>('');
  const [githubToken, setGithubToken] = useState<string>('');
  const [githubBusy, setGithubBusy] = useState<boolean>(false);

  // YouTube state (transient secret)
  const [ytName, setYtName] = useState<string>('');
  const [ytHandle, setYtHandle] = useState<string>('');
  const [ytApiKey, setYtApiKey] = useState<string>('');
  const [ytBusy, setYtBusy] = useState<boolean>(false);

  // Social / Freelance state (transient secrets)
  const [igHandle, setIgHandle] = useState<string>('');
  const [igToken, setIgToken] = useState<string>('');
  const [flLabel, setFlLabel] = useState<string>('');
  const [flToken, setFlToken] = useState<string>('');
  const [socialBusy, setSocialBusy] = useState<string | null>(null);

  const [statusNote, setStatusNote] = useState<string | null>(null);

  useEffect(() => {
    setStatusNote(null);
    return () => {
      // Ensure transient secrets are always scrubbed when switching steps or unmounting
      setProviderApiKey('');
      setGithubToken('');
      setYtApiKey('');
      setIgToken('');
      setFlToken('');
    };
  }, [stepId]);

  useEffect(() => {
    if (stepId !== 'model_provider') return;
    let active = true;
    void ipcBridge.mode.listProviders
      .invoke()
      .then((list) => {
        if (active && Array.isArray(list)) setProviderCount(list.length);
      })
      .catch((): void => undefined);
    return () => {
      active = false;
    };
  }, [stepId]);

  const handleDeleteCredential = async (cred: ConnectorCredentialSummary): Promise<void> => {
    const res = await ipcBridge.ecosystem.deleteConnectorCredential(cred.id);
    if (res.success) {
      messageApi.info?.(t('common.onboarding.disconnectedToast'));
      await onRefreshSnapshot();
    } else {
      messageApi.error?.('error' in res ? res.error : t('common.orgStates.errorDescription'));
    }
  };

  const renderConnectedCredentials = (types: readonly string[]) => {
    const matching = liveConnections.credentials.filter((c) => types.includes(c.connectorType));
    if (matching.length === 0) return null;
    return (
      <div className='flex flex-wrap items-center gap-8px'>
        {matching.map((cred) => (
          <div
            key={cred.id}
            className='inline-flex items-center gap-6px px-8px py-4px rounded-6px bg-2 border border-b-light text-12px'
          >
            <CheckOne size={13} className='text-success' />
            <span className='text-t-primary font-medium'>{cred.accountLabel || cred.connectorType}</span>
            <Tag size='small' color='green'>
              {t('common.onboarding.connected')}
            </Tag>
            <Button
              size='mini'
              type='text'
              icon={<Delete size={12} />}
              aria-label={`${t('common.onboarding.disconnect')} ${cred.accountLabel || cred.connectorType}`}
              onClick={() => void handleDeleteCredential(cred)}
            />
          </div>
        ))}
      </div>
    );
  };

  if (stepId === 'model_provider') {
    const selectedPreset = PROVIDER_PRESETS.find((p) => p.value === providerPlatform) ?? PROVIDER_PRESETS[0];

    const handleOAuthLogin = async (option: OAuthOption) => {
      const loginCall = option.invoke();
      if (!loginCall) {
        messageApi.warning?.(t('common.onboarding.steps.model_provider.oauthDesktopOnly'));
        return;
      }
      setOauthBusyId(option.id);
      try {
        const res = await loginCall;
        if (!res.success || !res.accessToken) {
          messageApi.error?.(res.error || t('common.orgStates.errorDescription'));
          return;
        }
        const accountLabel = res.email || res.name || option.label;
        const account: GatewayAccount = {
          id: `onboarding-${option.id}-${Date.now()}`,
          name: `${option.label} (${accountLabel})`,
          platform: option.platform,
          baseUrl: option.baseUrl,
          apiKey: res.accessToken,
          authType: 'oauth',
          oauth: {
            provider: option.id,
            refreshToken: res.refreshToken,
            expiresAt: res.expiresAt,
            email: res.email,
            accountId: res.accountId,
          },
          models: res.models && res.models.length > 0 ? res.models : option.defaultModels,
          enabled: true,
          status: 'active',
        };
        const saved = await window.electronAPI?.gatewaySaveAccount?.(account);
        if (saved && !saved.success) {
          messageApi.error?.(saved.error || t('common.orgStates.errorDescription'));
          return;
        }
        const summary = t('common.onboarding.steps.model_provider.oauthConnected', {
          provider: option.label,
          account: accountLabel,
        });
        setStatusNote(summary);
        messageApi.success?.(summary);
        setProviderCount((c) => c + 1);
        onConnectedSummary(summary);
      } finally {
        setOauthBusyId(null);
      }
    };

    const handleFetchModels = async () => {
      if (!providerApiKey.trim()) return;
      setProviderBusy(true);
      try {
        const res = await ipcBridge.mode.fetchModelList.invoke({
          platform: providerPlatform,
          base_url: providerBaseUrl.trim() || undefined,
          api_key: providerApiKey.trim(),
          try_fix: true,
        });
        const names = (res?.models ?? []).map((m) => (typeof m === 'string' ? m : m.id)).filter(Boolean);
        setFetchedModels(names);
        const msg = t('common.onboarding.steps.model_provider.modelsFound', { count: names.length });
        setStatusNote(msg);
        messageApi.success?.(msg);
      } catch (err) {
        messageApi.error?.(err instanceof Error ? err.message : t('common.orgStates.errorDescription'));
      } finally {
        setProviderBusy(false);
      }
    };

    const handleSaveProvider = async () => {
      const secret = providerApiKey.trim();
      if (!secret) return;
      setProviderBusy(true);
      try {
        await ipcBridge.mode.createProvider.invoke({
          platform: providerPlatform,
          name: selectedPreset.label,
          base_url: providerBaseUrl.trim() || selectedPreset.baseUrl,
          api_key: secret,
          models: fetchedModels.length > 0 ? fetchedModels : [selectedPreset.defaultModel],
          enabled: true,
        });
        // Scrub secret immediately
        setProviderApiKey('');
        setFetchedModels([]);
        setProviderCount((c) => c + 1);
        const summary = `${t('common.onboarding.steps.model_provider.providerSaved', { name: selectedPreset.label })} (${t('common.onboarding.secretRedacted')})`;
        setStatusNote(summary);
        messageApi.success?.(summary);
        onConnectedSummary(summary);
      } catch (err) {
        messageApi.error?.(err instanceof Error ? err.message : t('common.orgStates.errorDescription'));
      } finally {
        setProviderBusy(false);
      }
    };

    return (
      <div className='flex flex-col gap-10px'>
        {messageContextHolder}
        {providerCount > 0 && (
          <Tag size='small' color='green' className='self-start'>
            {t('common.onboarding.steps.model_provider.configuredCount', { count: providerCount })}
          </Tag>
        )}

        <div className={styles.actionPanel}>
          <div className='flex items-center gap-6px text-12px font-semibold text-t-primary'>
            <Robot size={14} className='text-primary' />
            <span>{t('common.onboarding.steps.model_provider.oauthHeading')}</span>
          </div>
          <div className='flex flex-wrap gap-8px'>
            {OAUTH_PROVIDERS.map((opt) => (
              <Button
                key={opt.id}
                size='small'
                type='outline'
                loading={oauthBusyId === opt.id}
                onClick={() => void handleOAuthLogin(opt)}
              >
                {opt.label}
              </Button>
            ))}
          </div>
        </div>

        <div className={styles.actionPanel}>
          <div className='flex items-center gap-6px text-12px font-semibold text-t-primary'>
            <Key size={14} className='text-primary' />
            <span>{t('common.onboarding.steps.model_provider.apiKeyHeading')}</span>
          </div>
          <div className={styles.formGrid}>
            <Select
              size='small'
              value={providerPlatform}
              aria-label={t('common.onboarding.steps.model_provider.platformLabel')}
              onChange={(val: GatewayPlatform) => {
                setProviderPlatform(val);
                const preset = PROVIDER_PRESETS.find((p) => p.value === val);
                if (preset) setProviderBaseUrl(preset.baseUrl);
              }}
            >
              {PROVIDER_PRESETS.map((preset) => (
                <Select.Option key={preset.value} value={preset.value}>
                  {preset.label}
                </Select.Option>
              ))}
            </Select>
            <Input
              size='small'
              value={providerBaseUrl}
              onChange={setProviderBaseUrl}
              placeholder={t('common.onboarding.steps.model_provider.baseUrlLabel')}
              aria-label={t('common.onboarding.steps.model_provider.baseUrlLabel')}
            />
          </div>
          <Input.Password
            size='small'
            value={providerApiKey}
            onChange={setProviderApiKey}
            placeholder={t('common.onboarding.provider.apiKeyPlaceholder')}
            aria-label={t('common.onboarding.provider.apiKeyLabel')}
            visibilityToggle
          />
          <div className='flex flex-wrap items-center gap-8px'>
            <Button
              size='small'
              type='secondary'
              loading={providerBusy}
              disabled={!providerApiKey.trim()}
              onClick={() => void handleFetchModels()}
            >
              {t('common.onboarding.steps.model_provider.fetchModels')}
            </Button>
            <Button
              size='small'
              type='primary'
              loading={providerBusy}
              disabled={!providerApiKey.trim()}
              onClick={() => void handleSaveProvider()}
            >
              {t('common.onboarding.steps.model_provider.saveProvider')}
            </Button>
          </div>
          <span className='text-11px text-t-tertiary'>{t('common.onboarding.provider.note')}</span>
        </div>

        {statusNote && <Alert type='success' content={statusNote} />}
      </div>
    );
  }

  if (stepId === 'mcp_servers') {
    const starterServers = CURATED_MCP_REGISTRY.filter((entry) => STARTER_MCP_IDS.has(entry.id));

    const toggleServer = (id: string) => {
      setSelectedMcpIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
    };

    const handleInstallSelected = async () => {
      const chosen = starterServers.filter((entry) => selectedMcpIds.includes(entry.id));
      if (chosen.length === 0) return;
      setMcpBusy(true);
      try {
        const imported = await ipcBridge.mcpService.batchImportServers.invoke({
          servers: chosen.map((entry) => ({
            name: entry.name,
            description: entry.description,
            transport: entry.transport,
            enabled: true,
          })),
        });
        const names = (imported?.length ? imported.map((s) => s.name) : chosen.map((c) => c.name)).filter(Boolean);
        setInstalledMcpNames(names);
        const msg = t('common.onboarding.steps.mcp_servers.installedToast', { count: names.length });
        setStatusNote(`${msg}: ${names.join(', ')}`);
        messageApi.success?.(msg);
        onConnectedSummary(`${msg} (${names.join(', ')})`);
      } catch (err) {
        messageApi.error?.(err instanceof Error ? err.message : t('common.orgStates.errorDescription'));
      } finally {
        setMcpBusy(false);
      }
    };

    const handleTestFirst = async () => {
      const target = starterServers.find((entry) => selectedMcpIds.includes(entry.id));
      if (!target) return;
      setMcpBusy(true);
      try {
        const now = Date.now();
        const res = await ipcBridge.mcpService.testMcpConnection.invoke({
          id: target.id,
          name: target.name,
          description: target.description,
          enabled: true,
          transport: target.transport,
          original_json: JSON.stringify({ [target.name]: target.transport }),
          created_at: now,
          updated_at: now,
        });
        if (res?.success) {
          const okText = t('common.onboarding.steps.mcp_servers.testSuccess', { name: target.title });
          setStatusNote(okText);
          messageApi.success?.(okText);
        } else {
          messageApi.warning?.(
            res?.error || t('common.onboarding.steps.mcp_servers.testFailed', { name: target.title })
          );
        }
      } catch (err) {
        messageApi.error?.(err instanceof Error ? err.message : t('common.orgStates.errorDescription'));
      } finally {
        setMcpBusy(false);
      }
    };

    return (
      <div className='flex flex-col gap-10px'>
        {messageContextHolder}
        <div className={styles.cardChoiceGrid}>
          {starterServers.map((entry) => {
            const checked = selectedMcpIds.includes(entry.id);
            return (
              <div
                key={entry.id}
                className={`${styles.choiceCard} ${checked ? styles.choiceCardSelected : ''}`}
                onClick={() => toggleServer(entry.id)}
              >
                <div className='flex items-center justify-between gap-6px'>
                  <Checkbox
                    checked={checked}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => toggleServer(entry.id)}
                  >
                    <span className='text-12px font-semibold text-t-primary'>{entry.title}</span>
                  </Checkbox>
                  <Tag size='small' bordered={false}>
                    {entry.category}
                  </Tag>
                </div>
                <span className='text-11px text-t-secondary'>{entry.description}</span>
              </div>
            );
          })}
        </div>

        <div className='flex flex-wrap items-center gap-8px'>
          <Button
            size='small'
            type='primary'
            icon={<Plug size={13} />}
            loading={mcpBusy}
            disabled={selectedMcpIds.length === 0}
            onClick={() => void handleInstallSelected()}
          >
            {t('common.onboarding.steps.mcp_servers.installSelected', { count: selectedMcpIds.length })}
          </Button>
          <Button
            size='small'
            type='secondary'
            loading={mcpBusy}
            disabled={selectedMcpIds.length === 0}
            onClick={() => void handleTestFirst()}
          >
            {t('common.onboarding.steps.mcp_servers.testSelected')}
          </Button>
          {installedMcpNames.length > 0 && (
            <Tag size='small' color='green'>
              {installedMcpNames.length} {t('common.onboarding.connected')}
            </Tag>
          )}
        </div>

        {statusNote && <Alert type='success' content={statusNote} />}
      </div>
    );
  }

  if (stepId === 'google_workspace') {
    const serviceOptions: Array<{ value: GoogleWorkspaceServiceId; label: string }> = [
      { value: 'gmail', label: t('common.onboarding.steps.google_workspace.serviceGmail') },
      { value: 'calendar', label: t('common.onboarding.steps.google_workspace.serviceCalendar') },
      { value: 'drive', label: t('common.onboarding.steps.google_workspace.serviceDrive') },
      { value: 'youtube', label: t('common.onboarding.steps.google_workspace.serviceYoutube') },
    ];

    const handleConnectGoogle = async () => {
      if (googleServices.length === 0) return;
      setGoogleBusy(true);
      try {
        const res = await ipcBridge.ecosystem.connectGoogleWorkspace({ services: googleServices });
        if (!res.success) {
          messageApi.error?.('error' in res ? res.error : t('common.orgStates.errorDescription'));
          return;
        }
        const summary = t('common.onboarding.steps.google_workspace.connectedSummary', {
          email: res.data.email || res.data.name || 'Google',
        });
        setStatusNote(summary);
        messageApi.success?.(summary);
        await onRefreshSnapshot();
        onConnectedSummary(summary);
      } finally {
        setGoogleBusy(false);
      }
    };

    return (
      <div className='flex flex-col gap-10px'>
        {messageContextHolder}
        {renderConnectedCredentials(['gmail', 'google_calendar', 'google_drive', 'google_sheets'])}
        <div className={styles.actionPanel}>
          <Checkbox.Group
            value={googleServices}
            onChange={(vals) => setGoogleServices(vals as GoogleWorkspaceServiceId[])}
            className='flex flex-wrap gap-10px'
          >
            {serviceOptions.map((opt) => (
              <Checkbox key={opt.value} value={opt.value}>
                {opt.label}
              </Checkbox>
            ))}
          </Checkbox.Group>
          <div>
            <Button
              size='small'
              type='primary'
              icon={<LinkCloud size={14} />}
              loading={googleBusy}
              disabled={googleServices.length === 0}
              onClick={() => void handleConnectGoogle()}
            >
              {t('common.onboarding.steps.google_workspace.connectButton')}
            </Button>
          </div>
        </div>
        {statusNote && <Alert type='success' content={statusNote} />}
      </div>
    );
  }

  if (stepId === 'github_account') {
    const handleSaveGithub = async () => {
      const secret = githubToken.trim();
      if (!secret) return;
      setGithubBusy(true);
      try {
        const label = githubLabel.trim() || 'GitHub';
        const res = await ipcBridge.ecosystem.saveConnectorCredential({
          id: 'github:default',
          connectorType: 'github',
          accountLabel: label,
          secret,
          scopes: ['repo', 'read:user'],
        });
        setGithubToken('');
        if (!res.success) {
          messageApi.error?.('error' in res ? res.error : t('common.orgStates.errorDescription'));
          return;
        }
        const summary = `${t('common.onboarding.steps.github_account.connectedSummary', { label })} (${t('common.onboarding.secretRedacted')})`;
        setStatusNote(summary);
        messageApi.success?.(summary);
        await onRefreshSnapshot();
        onConnectedSummary(summary);
      } finally {
        setGithubBusy(false);
      }
    };

    return (
      <div className='flex flex-col gap-10px'>
        {messageContextHolder}
        {renderConnectedCredentials(['github'])}
        <div className={styles.actionPanel}>
          <Input
            size='small'
            value={githubLabel}
            onChange={setGithubLabel}
            placeholder={t('common.onboarding.steps.github_account.labelPlaceholder')}
          />
          <Input.Password
            size='small'
            value={githubToken}
            onChange={setGithubToken}
            placeholder={t('common.onboarding.steps.github_account.tokenPlaceholder')}
            aria-label={t('common.onboarding.steps.github_account.tokenPlaceholder')}
            visibilityToggle
          />
          <div>
            <Button
              size='small'
              type='primary'
              icon={<Github size={14} />}
              loading={githubBusy}
              disabled={!githubToken.trim()}
              onClick={() => void handleSaveGithub()}
            >
              {t('common.onboarding.steps.github_account.saveVault')}
            </Button>
          </div>
        </div>
        {statusNote && <Alert type='success' content={statusNote} />}
      </div>
    );
  }

  if (stepId === 'youtube_account') {
    const handleYoutubeOAuth = async () => {
      setYtBusy(true);
      try {
        const res = await ipcBridge.ecosystem.connectGoogleWorkspace({ services: ['youtube'] });
        if (!res.success) {
          messageApi.error?.('error' in res ? res.error : t('common.orgStates.errorDescription'));
          return;
        }
        const summary = t('common.onboarding.steps.youtube_account.connectedSummary', {
          name: res.data.email || res.data.name || 'YouTube',
        });
        setStatusNote(summary);
        messageApi.success?.(summary);
        await onRefreshSnapshot();
        onConnectedSummary(summary);
      } finally {
        setYtBusy(false);
      }
    };

    const handleSaveYoutubeChannel = async () => {
      const displayName = ytName.trim();
      if (!displayName) return;
      setYtBusy(true);
      try {
        const apiKey = ytApiKey.trim();
        if (apiKey) {
          const credRes = await ipcBridge.ecosystem.saveConnectorCredential({
            id: 'youtube:api',
            connectorType: 'youtube',
            accountLabel: displayName,
            secret: apiKey,
          });
          setYtApiKey('');
          if (!credRes.success) {
            messageApi.error?.('error' in credRes ? credRes.error : t('common.orgStates.errorDescription'));
            return;
          }
        }
        const channelSlug =
          displayName
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .slice(0, 40) || 'primary';
        const chRes = await ipcBridge.ecosystem.upsertSocialChannel({
          id: `yt:${channelSlug}`,
          departmentId: null,
          projectId: null,
          platform: 'youtube',
          accountId: 'youtube:api',
          handle: ytHandle.trim() || null,
          displayName,
          status: apiKey ? 'live' : 'unconnected',
          autonomyPolicy: 'approval_required',
          lastSyncedAt: null,
        });
        if (!chRes.success) {
          messageApi.error?.('error' in chRes ? chRes.error : t('common.orgStates.errorDescription'));
          return;
        }
        const summary = t('common.onboarding.steps.youtube_account.connectedSummary', { name: displayName });
        setStatusNote(summary);
        messageApi.success?.(summary);
        await onRefreshSnapshot();
        onConnectedSummary(summary);
      } finally {
        setYtBusy(false);
      }
    };

    return (
      <div className='flex flex-col gap-10px'>
        {messageContextHolder}
        {renderConnectedCredentials(['youtube'])}
        <div className={styles.actionPanel}>
          <div>
            <Button
              size='small'
              type='primary'
              icon={<VideoTwo size={14} />}
              loading={ytBusy}
              onClick={() => void handleYoutubeOAuth()}
            >
              {t('common.onboarding.steps.youtube_account.oauthButton')}
            </Button>
          </div>
          <div className={styles.formGrid}>
            <Input
              size='small'
              value={ytName}
              onChange={setYtName}
              placeholder={t('common.onboarding.steps.youtube_account.channelNamePlaceholder')}
            />
            <Input
              size='small'
              value={ytHandle}
              onChange={setYtHandle}
              placeholder={t('common.onboarding.steps.youtube_account.channelHandlePlaceholder')}
            />
          </div>
          <Input.Password
            size='small'
            value={ytApiKey}
            onChange={setYtApiKey}
            placeholder={t('common.onboarding.steps.youtube_account.apiKeyPlaceholder')}
            aria-label={t('common.onboarding.steps.youtube_account.apiKeyPlaceholder')}
            visibilityToggle
          />
          <div>
            <Button
              size='small'
              type='secondary'
              loading={ytBusy}
              disabled={!ytName.trim()}
              onClick={() => void handleSaveYoutubeChannel()}
            >
              {t('common.onboarding.steps.youtube_account.saveChannel')}
            </Button>
          </div>
        </div>
        {statusNote && <Alert type='success' content={statusNote} />}
      </div>
    );
  }

  if (stepId === 'social_accounts') {
    const handleSaveInstagram = async () => {
      const token = igToken.trim();
      const rawInput = igHandle.trim();
      const handle = rawInput || 'Instagram';
      if (!token) return;
      setSocialBusy('instagram');
      try {
        // Key each Instagram account uniquely by igUserId (if numeric ID entered) or normalized handle slug
        // so multiple Instagram accounts can be connected without overwriting 'instagram:default'.
        const numericIdMatch = /^\d{5,32}$/.test(rawInput) ? rawInput : null;
        const cleanedHandleSlug = rawInput
          .toLowerCase()
          .replace(/^@+/, '')
          .replace(/[^a-z0-9._-]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 40);
        const slug = numericIdMatch ?? (cleanedHandleSlug || 'default');
        const credentialId = `instagram:${slug}`;
        const formattedHandle = numericIdMatch ? numericIdMatch : handle.startsWith('@') ? handle : `@${handle}`;

        const res = await ipcBridge.ecosystem.saveConnectorCredential({
          id: credentialId,
          connectorType: 'instagram',
          accountLabel: formattedHandle,
          payload: {
            accessToken: token,
            igUserId: slug,
            handle: formattedHandle,
          },
        });
        setIgToken('');
        setIgHandle('');
        if (!res.success) {
          messageApi.error?.('error' in res ? res.error : t('common.orgStates.errorDescription'));
          return;
        }
        await ipcBridge.ecosystem.upsertSocialChannel({
          id: `ig:${slug}`,
          departmentId: null,
          projectId: null,
          platform: 'instagram',
          accountId: slug,
          handle: formattedHandle,
          displayName: handle,
          status: 'live',
          autonomyPolicy: 'approval_required',
          lastSyncedAt: null,
        });
        const summary = `${t('common.onboarding.steps.social_accounts.connectedSummary', { platform: 'Instagram', label: handle })} (${t('common.onboarding.secretRedacted')})`;
        setStatusNote(summary);
        messageApi.success?.(summary);
        await onRefreshSnapshot();
        onConnectedSummary(summary);
      } finally {
        setSocialBusy(null);
      }
    };

    const handleBrowserSignIn = async (platform: 'X' | 'LinkedIn') => {
      const url = platform === 'X' ? 'https://x.com/login' : 'https://www.linkedin.com/login';
      const domain = platform === 'X' ? 'x.com' : 'linkedin.com';
      setSocialBusy(platform);
      try {
        if (window.electronAPI?.browserCreateProfile) {
          await window.electronAPI.browserCreateProfile({
            name: `Onboarding ${platform}`,
            backend: 'embedded',
            mode: 'act',
            allowedDomains: [domain],
          });
        }
        if (window.electronAPI?.browserNavigate) {
          await window.electronAPI.browserNavigate(url);
        }
        const msg = t('common.onboarding.steps.social_accounts.browserOpened', { platform });
        setStatusNote(msg);
        messageApi.info?.(msg);
        onConnectedSummary(msg);
      } catch (err) {
        messageApi.error?.(err instanceof Error ? err.message : t('common.orgStates.errorDescription'));
      } finally {
        setSocialBusy(null);
      }
    };

    const handleSaveFreelancer = async () => {
      const token = flToken.trim();
      if (!token) return;
      const label = flLabel.trim() || 'Freelancer';
      setSocialBusy('freelancer');
      try {
        const res = await ipcBridge.ecosystem.saveConnectorCredential({
          id: 'freelancer:default',
          connectorType: 'freelancer',
          accountLabel: label,
          secret: token,
        });
        setFlToken('');
        if (!res.success) {
          messageApi.error?.('error' in res ? res.error : t('common.orgStates.errorDescription'));
          return;
        }
        const summary = `${t('common.onboarding.steps.social_accounts.connectedSummary', { platform: 'Freelancer', label })} (${t('common.onboarding.secretRedacted')})`;
        setStatusNote(summary);
        messageApi.success?.(summary);
        await onRefreshSnapshot();
        onConnectedSummary(summary);
      } finally {
        setSocialBusy(null);
      }
    };

    return (
      <div className='flex flex-col gap-10px'>
        {messageContextHolder}
        {renderConnectedCredentials(['instagram', 'x', 'linkedin', 'freelancer'])}

        <div className={styles.actionPanel}>
          <span className='text-12px font-semibold text-t-primary'>
            {t('common.onboarding.steps.social_accounts.instagramHeading')}
          </span>
          <div className={styles.formGrid}>
            <Input
              size='small'
              value={igHandle}
              onChange={setIgHandle}
              placeholder={t('common.onboarding.steps.social_accounts.instagramHandlePlaceholder')}
            />
            <Input.Password
              size='small'
              value={igToken}
              onChange={setIgToken}
              placeholder={t('common.onboarding.steps.social_accounts.instagramTokenPlaceholder')}
              aria-label={t('common.onboarding.steps.social_accounts.instagramTokenPlaceholder')}
              visibilityToggle
            />
          </div>
          <div>
            <Button
              size='small'
              type='primary'
              loading={socialBusy === 'instagram'}
              disabled={!igToken.trim()}
              onClick={() => void handleSaveInstagram()}
            >
              {t('common.onboarding.steps.social_accounts.saveInstagram')}
            </Button>
          </div>
        </div>

        <div className={styles.actionPanel}>
          <span className='text-12px font-semibold text-t-primary'>
            {t('common.onboarding.steps.social_accounts.browserHeading')}
          </span>
          <div className='flex flex-wrap gap-8px'>
            <Button
              size='small'
              type='outline'
              icon={<Browser size={13} />}
              loading={socialBusy === 'X'}
              onClick={() => void handleBrowserSignIn('X')}
            >
              {t('common.onboarding.steps.social_accounts.signInX')}
            </Button>
            <Button
              size='small'
              type='outline'
              icon={<Browser size={13} />}
              loading={socialBusy === 'LinkedIn'}
              onClick={() => void handleBrowserSignIn('LinkedIn')}
            >
              {t('common.onboarding.steps.social_accounts.signInLinkedIn')}
            </Button>
          </div>
        </div>

        <div className={styles.actionPanel}>
          <span className='text-12px font-semibold text-t-primary'>
            {t('common.onboarding.steps.social_accounts.freelancerHeading')}
          </span>
          <div className={styles.formGrid}>
            <Input
              size='small'
              value={flLabel}
              onChange={setFlLabel}
              placeholder={t('common.onboarding.steps.social_accounts.freelancerLabelPlaceholder')}
            />
            <Input.Password
              size='small'
              value={flToken}
              onChange={setFlToken}
              placeholder={t('common.onboarding.steps.social_accounts.freelancerTokenPlaceholder')}
              aria-label={t('common.onboarding.steps.social_accounts.freelancerTokenPlaceholder')}
              visibilityToggle
            />
          </div>
          <div>
            <Button
              size='small'
              type='secondary'
              loading={socialBusy === 'freelancer'}
              disabled={!flToken.trim()}
              onClick={() => void handleSaveFreelancer()}
            >
              {t('common.onboarding.steps.social_accounts.saveFreelancer')}
            </Button>
          </div>
        </div>

        {statusNote && <Alert type='success' content={statusNote} />}
      </div>
    );
  }

  return null;
};
