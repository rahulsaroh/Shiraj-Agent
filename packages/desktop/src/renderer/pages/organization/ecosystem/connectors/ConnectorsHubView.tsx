/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Progress, Switch, Tag } from '@arco-design/web-react';
import {
  AddOne,
  Copy,
  DataSheet,
  Iphone,
  LinkCloud,
  Refresh,
  SunOne,
  Telegram,
  VideoTwo,
  Watch,
} from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { ecosystem as ecosystemIpc, webui as webuiIpc } from '@/common/adapter/ipcBridge';
import { WEBUI_DEFAULT_PORT } from '@/common/config/constants';
import type { ConnectorHealthStatus } from '@/common/ecosystem/types';
import { OPEN_ONBOARDING_EVENT } from '@/renderer/components/onboarding';
import { MetricCardShell } from '../charts/MetricCardShell';
import { useEcosystemConnectorsAndJobs } from '../store';
import { ConnectedAccountsHub } from './ConnectedAccountsHub';
import { DeviceQrPairingModal } from './DeviceQrPairingModal';
import { SheetMappingWizard } from './SheetMappingWizard';
import { TemplateExportPanel } from './TemplateExportPanel';
import hubStyles from '../EcosystemHub.module.css';

type TailscaleUiState = {
  installed: boolean;
  running: boolean;
  serving: boolean;
  httpsBaseUrl: string | null;
  mobilePwaUrl: string | null;
  actionHint: string | null;
};

type ConnectorCardDescriptor = {
  id: string;
  tier: 1 | 2;
  connectorType: string;
  title: string;
  subtitle: string;
  sourceLabel: string;
  icon: React.ReactNode;
  bindingAppId?: string;
};

const CONNECTOR_CATALOG: ConnectorCardDescriptor[] = [
  {
    id: 'tier1-gym-mentor',
    tier: 1,
    connectorType: 'google_sheets',
    title: 'AI Gym Mentor (Google Sheets V2)',
    subtitle: 'Workouts_Log, Cardio_Log & Body_Measurements auto-discovery',
    sourceLabel: 'Gym Mentor Sheet',
    icon: <DataSheet size={16} />,
    bindingAppId: 'gym_mentor',
  },
  {
    id: 'tier1-habit-tracker',
    tier: 1,
    connectorType: 'google_sheets',
    title: 'Habit Tracker (Google Sheets 2-Way)',
    subtitle: 'Dual V2 Row-16 / Legacy matrix with non-destructive conflict queue',
    sourceLabel: 'HabitTracker.gsheet',
    icon: <DataSheet size={16} />,
    bindingAppId: 'habit_tracker',
  },
  {
    id: 'tier1-habit-flow',
    tier: 1,
    connectorType: 'google_sheets',
    title: 'Habit Flow (Mood Journal)',
    subtitle: '5 frequency tabs + Mood_Log emotions & notes',
    sourceLabel: 'Habit Flow Sheet',
    icon: <DataSheet size={16} />,
    bindingAppId: 'habit_flow',
  },
  {
    id: 'tier1-phone-steps',
    tier: 1,
    connectorType: 'companion_device',
    title: 'Phone Companion & Steps',
    subtitle: 'Direct Companion Sync v1 + Android Health Connect steps & tasks',
    sourceLabel: 'Companion API',
    icon: <Iphone size={16} />,
  },
  {
    id: 'tier1-wearos',
    tier: 1,
    connectorType: 'wearos',
    title: 'Wear OS Smartwatch Bridge',
    subtitle: 'Gym Mentor watch_connectivity + 3 Wear OS Tiles (off-wrist publish locked)',
    sourceLabel: 'Wear OS Bridge',
    icon: <Watch size={16} />,
  },
  {
    id: 'tier2-youtube',
    tier: 2,
    connectorType: 'youtube',
    title: 'YouTube Data & Analytics',
    subtitle: 'Batched videos.list, 80% daily quota guardrail & private draft uploads',
    sourceLabel: 'YouTube API v3',
    icon: <VideoTwo size={16} />,
  },
  {
    id: 'tier2-instagram',
    tier: 2,
    connectorType: 'instagram',
    title: 'Instagram Graph API',
    subtitle: 'Unified views metric, 45-day token auto-refresh & 50/24h publish cap',
    sourceLabel: 'Meta Graph v22',
    icon: <LinkCloud size={16} />,
  },
  {
    id: 'tier2-dev',
    tier: 2,
    connectorType: 'github',
    title: 'GitHub / Stores / Web Analytics',
    subtitle: 'Local Git, GitHub REST, Play/App Store CSV & Plausible/GA4',
    sourceLabel: 'Dev Analytics',
    icon: <LinkCloud size={16} />,
  },
  {
    id: 'tier2-freelance',
    tier: 2,
    connectorType: 'freelancer',
    title: 'Freelancer / Gmail Job Alerts',
    subtitle: 'Strict Green-Zone only: API & email leads, human-approved submission',
    sourceLabel: 'Green-Zone CRM',
    icon: <LinkCloud size={16} />,
  },
  {
    id: 'tier2-telegram',
    tier: 2,
    connectorType: 'telegram',
    title: 'Telegram Bot & Watch W1',
    subtitle: '/briefing, /log, /done, /pause quick commands & digest delivery',
    sourceLabel: 'Telegram Bot',
    icon: <Telegram size={16} />,
  },
];

function badgeColorForStatus(status: ConnectorHealthStatus): string {
  switch (status) {
    case 'live':
      return 'green';
    case 'cached_stale':
      return 'orangered';
    case 'auth_required':
    case 'degraded':
      return 'red';
    default:
      return 'gray';
  }
}

export const ConnectorsHubView: React.FC = () => {
  const { t } = useTranslation();
  const { sheetBindings, devices, connectors, refresh } = useEcosystemConnectorsAndJobs();
  const [wizardVisible, setWizardVisible] = useState<boolean>(false);
  const [pairingVisible, setPairingVisible] = useState<boolean>(false);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [tsBusy, setTsBusy] = useState<boolean>(false);
  const [tsCopied, setTsCopied] = useState<boolean>(false);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);
  const [tailscale, setTailscale] = useState<TailscaleUiState>({
    installed: false,
    running: false,
    serving: false,
    httpsBaseUrl: null,
    mobilePwaUrl: null,
    actionHint: null,
  });

  const loadTailscale = useCallback(async () => {
    const res = await ecosystemIpc.getTailscaleHttpsStatus();
    if (res.success) {
      const d = res.data;
      setTailscale({
        installed: Boolean(d.installed),
        running: Boolean(d.running),
        serving: Boolean(d.serving),
        httpsBaseUrl: typeof d.httpsBaseUrl === 'string' ? d.httpsBaseUrl : null,
        mobilePwaUrl: typeof d.mobilePwaUrl === 'string' ? d.mobilePwaUrl : null,
        actionHint: typeof d.actionHint === 'string' ? d.actionHint : null,
      });
    }
  }, []);

  useEffect(() => {
    void loadTailscale();
  }, [loadTailscale]);

  const handleToggleTailscale = async (nextChecked: boolean): Promise<void> => {
    setTsBusy(true);
    setStatusFeedback(null);
    try {
      let localPort = WEBUI_DEFAULT_PORT;
      if (nextChecked) {
        try {
          const webuiStatus = await webuiIpc.getStatus.invoke();
          if (typeof webuiStatus?.port === 'number' && webuiStatus.port > 0) {
            localPort = webuiStatus.port;
          }
        } catch {
          // Fall back to default port when WebUI status is unavailable
        }
      }
      const res = nextChecked
        ? await ecosystemIpc.enableTailscaleHttps(localPort)
        : await ecosystemIpc.disableTailscaleHttps();
      if (res.success) {
        const d = res.data;
        setTailscale({
          installed: Boolean(d.installed),
          running: Boolean(d.running),
          serving: Boolean(d.serving),
          httpsBaseUrl: typeof d.httpsBaseUrl === 'string' ? d.httpsBaseUrl : null,
          mobilePwaUrl: typeof d.mobilePwaUrl === 'string' ? d.mobilePwaUrl : null,
          actionHint: typeof d.actionHint === 'string' ? d.actionHint : null,
        });
      } else {
        setStatusFeedback('error' in res ? res.error : 'Failed to update Tailscale HTTPS Serve.');
      }
    } finally {
      setTsBusy(false);
    }
  };

  const handleSyncCard = async (card: ConnectorCardDescriptor): Promise<void> => {
    setSyncingId(card.id);
    setStatusFeedback(null);
    try {
      const matchingBinding = card.bindingAppId ? sheetBindings.find((b) => b.appId === card.bindingAppId) : undefined;
      if (matchingBinding) {
        const res = await ecosystemIpc.syncGoogleSheetBinding(matchingBinding.id);
        if (!res.success) {
          setStatusFeedback('error' in res ? res.error : 'Failed to sync Google Sheet.');
        }
      }
      await refresh();
    } finally {
      setSyncingId(null);
    }
  };

  const resolveCardState = (card: ConnectorCardDescriptor) => {
    const binding = card.bindingAppId ? sheetBindings.find((b) => b.appId === card.bindingAppId) : undefined;
    const activeDevices = devices.filter((d) => !d.revokedAt);

    // Tier 1 custom apps & devices resolve strictly by their own exact appId / device binding
    // so an unmapped app (e.g. Habit Flow) never inherits 'live' from another Google Sheet!
    if (card.tier === 1) {
      let status: ConnectorHealthStatus = 'unconnected';
      if (card.bindingAppId) {
        status = binding ? binding.lastStatus : 'unconnected';
      } else if (card.id === 'tier1-phone-steps') {
        const hasPhoneOrSteps = activeDevices.some(
          (d) =>
            d.appId === 'step_count' ||
            d.appId === 'mobile_pwa' ||
            d.platform === 'android' ||
            d.platform === 'ios' ||
            d.platform === 'pwa'
        );
        status = hasPhoneOrSteps ? 'live' : 'unconnected';
      } else if (card.id === 'tier1-wearos') {
        const hasWatch =
          activeDevices.some((d) => d.platform === 'wearos' || d.platform === 'watchos') ||
          connectors.some((c) => c.connectorType === 'wearos' && c.status === 'live');
        status = hasWatch ? 'live' : 'unconnected';
      }
      return { status, binding, runtime: undefined, quotaUsed: 0, quotaLimit: null, quotaPct: null };
    }

    const runtime = connectors.find((c) => c.connectorType === card.connectorType);
    const status: ConnectorHealthStatus = runtime?.status ?? 'unconnected';
    const quotaUsed = runtime?.quotaUsed ?? 0;
    const quotaLimit = runtime?.quotaLimit ?? null;
    const quotaPct = quotaLimit && quotaLimit > 0 ? Math.min(100, Math.round((quotaUsed / quotaLimit) * 100)) : null;
    return { status, binding, runtime, quotaUsed, quotaLimit, quotaPct };
  };

  const activeSourcesCount =
    sheetBindings.filter((b) => b.enabled).length +
    devices.length +
    connectors.filter((c) => c.status === 'live').length;

  const tier1Cards = CONNECTOR_CATALOG.filter((c) => c.tier === 1);
  const tier2Cards = CONNECTOR_CATALOG.filter((c) => c.tier === 2);

  return (
    <div className='flex flex-col gap-5 w-full min-w-0'>
      {/* Hero Header: "N Sources. One View." */}
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <div>
          <h2 className='text-lg font-bold text-t-primary m-0'>
            {t('ecosystem.connectors.heroTitle', {
              defaultValue: `${Math.max(activeSourcesCount, CONNECTOR_CATALOG.length)} Sources. One View.`,
            })}
          </h2>
          <p className='text-xs text-t-secondary m-0 mt-0.5'>
            {t('ecosystem.connectors.heroSubtitle', {
              defaultValue:
                'Unified Google Sheets, custom Flutter apps, Wear OS watch bridge, and Green-Zone business APIs.',
            })}
          </p>
        </div>

        <div className='flex flex-wrap items-center gap-2'>
          <Button
            type='secondary'
            icon={<SunOne size={14} />}
            data-testid='connectors-guided-setup-btn'
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent(OPEN_ONBOARDING_EVENT, { detail: { startStepId: 'google_workspace' } })
              )
            }
          >
            {t('common.onboarding.guidedSetup')}
          </Button>
          <Button type='outline' icon={<Iphone size={14} />} onClick={() => setPairingVisible(true)}>
            {t('ecosystem.connectors.pairDeviceQr', { defaultValue: 'Pair Device (QR)' })}
          </Button>
          <Button type='primary' icon={<AddOne size={14} />} onClick={() => setWizardVisible(true)}>
            {t('ecosystem.connectors.connectNewApp', { defaultValue: '+ Connect New Custom App / Sheet' })}
          </Button>
        </div>
      </div>

      {/* Tailscale HTTPS Serve Control Banner */}
      <Card
        bordered
        className='rounded-xl bg-1 border-b-light'
        bodyStyle={{
          padding: '12px 16px',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
        }}
      >
        <div className='flex flex-col gap-0.5 min-w-0'>
          <div className='flex items-center gap-2'>
            <LinkCloud size={16} className='text-primary' />
            <span className='text-sm font-semibold text-t-primary'>
              {t('ecosystem.connectors.tailscaleTitle', {
                defaultValue: 'Tailscale HTTPS Serve (Mobile Companion PWA)',
              })}
            </span>
            <Tag size='small' color={tailscale.serving ? 'green' : 'gray'}>
              {tailscale.serving
                ? t('ecosystem.connectors.tailscaleActive', { defaultValue: 'HTTPS Live' })
                : t('ecosystem.connectors.tailscaleOff', { defaultValue: 'Off' })}
            </Tag>
          </div>
          <div className='text-xs text-t-secondary truncate'>
            {tailscale.mobilePwaUrl ? (
              <span className='font-mono text-primary'>{tailscale.mobilePwaUrl}</span>
            ) : (
              tailscale.actionHint ||
              t('ecosystem.connectors.tailscaleHint', {
                defaultValue:
                  'Enable Tailscale HTTPS to install the /m Mobile Companion PWA and unlock Jarvis phone microphone.',
              })
            )}
          </div>
        </div>

        <div className='flex items-center gap-2'>
          {tailscale.mobilePwaUrl && (
            <Button
              size='small'
              type='secondary'
              icon={<Copy size={12} />}
              onClick={() => {
                if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText && tailscale.mobilePwaUrl) {
                  void navigator.clipboard.writeText(tailscale.mobilePwaUrl);
                }
                setTsCopied(true);
                setTimeout(() => setTsCopied(false), 1800);
              }}
            >
              {tsCopied
                ? t('ecosystem.common.copied', { defaultValue: 'Copied' })
                : t('ecosystem.connectors.copyPwaUrl', { defaultValue: 'Copy /m URL' })}
            </Button>
          )}
          <Switch
            checked={tailscale.serving}
            loading={tsBusy}
            aria-label={t('ecosystem.connectors.tailscaleToggleAria', { defaultValue: 'Toggle Tailscale HTTPS Serve' })}
            onChange={(checked) => void handleToggleTailscale(checked)}
          />
        </div>
      </Card>

      {statusFeedback && (
        <Alert type='warning' content={statusFeedback} closable onClose={() => setStatusFeedback(null)} />
      )}

      {/* Multi-Account Connected Accounts Hub (Mail, Social, Health & Social Browser Mirror) */}
      <ConnectedAccountsHub onOpenQrPairing={() => setPairingVisible(true)} />

      {/* Tier 1 — My Custom Apps & Devices */}
      <section className='flex flex-col gap-2.5'>
        <div className='text-xs font-semibold uppercase tracking-wide text-t-tertiary'>
          {t('ecosystem.connectors.tier1Heading', { defaultValue: 'Tier 1 — My Custom Apps & Devices' })}
        </div>
        <div className={hubStyles.fluidCardGrid}>
          {tier1Cards.map((card) => {
            const info = resolveCardState(card);
            return (
              <MetricCardShell
                key={card.id}
                title={card.title}
                icon={card.icon}
                headerExtra={
                  <Tag size='small' color={badgeColorForStatus(info.status)}>
                    {info.status.replace('_', ' ')}
                  </Tag>
                }
                provenance={{
                  sourceLabel: card.sourceLabel,
                  status: info.status,
                  freshnessLabel: info.binding?.headRevisionId
                    ? `Rev ${info.binding.headRevisionId.slice(0, 8)}`
                    : undefined,
                }}
              >
                <div className='flex flex-col gap-3'>
                  <p className='text-xs text-t-secondary m-0'>{card.subtitle}</p>
                  <div className='flex items-center justify-between gap-2'>
                    <Button
                      size='small'
                      type='secondary'
                      icon={<Refresh size={12} />}
                      loading={syncingId === card.id}
                      onClick={() => void handleSyncCard(card)}
                    >
                      {t('ecosystem.connectors.syncNow', { defaultValue: 'Sync now' })}
                    </Button>
                    {card.bindingAppId ? (
                      <Button size='small' type='text' onClick={() => setWizardVisible(true)}>
                        {t('ecosystem.connectors.configureSheet', { defaultValue: 'Map Sheet' })}
                      </Button>
                    ) : (
                      <Button size='small' type='text' onClick={() => setPairingVisible(true)}>
                        {t('ecosystem.connectors.pairQrShort', { defaultValue: 'Pair QR' })}
                      </Button>
                    )}
                  </div>
                </div>
              </MetricCardShell>
            );
          })}
        </div>
      </section>

      {/* Tier 2 — Platform & Business Connectors */}
      <section className='flex flex-col gap-2.5'>
        <div className='text-xs font-semibold uppercase tracking-wide text-t-tertiary'>
          {t('ecosystem.connectors.tier2Heading', { defaultValue: 'Tier 2 — Platform & Business Connectors' })}
        </div>
        <div className={hubStyles.fluidCardGrid}>
          {tier2Cards.map((card) => {
            const info = resolveCardState(card);
            return (
              <MetricCardShell
                key={card.id}
                title={card.title}
                icon={card.icon}
                headerExtra={
                  <Tag size='small' color={badgeColorForStatus(info.status)}>
                    {info.status.replace('_', ' ')}
                  </Tag>
                }
                provenance={{
                  sourceLabel: card.sourceLabel,
                  status: info.status,
                }}
              >
                <div className='flex flex-col gap-3'>
                  <p className='text-xs text-t-secondary m-0'>{card.subtitle}</p>

                  {info.quotaPct !== null && (
                    <div className='flex flex-col gap-1'>
                      <div className='flex justify-between text-[11px] text-t-tertiary'>
                        <span>{t('ecosystem.connectors.dailyQuota', { defaultValue: 'Daily API quota' })}</span>
                        <span>
                          {info.quotaUsed} / {info.quotaLimit}
                        </span>
                      </div>
                      <Progress
                        percent={info.quotaPct}
                        size='small'
                        showText={false}
                        status={info.quotaPct >= 80 ? 'warning' : 'normal'}
                      />
                    </div>
                  )}

                  <div className='flex items-center justify-between gap-2'>
                    <Button
                      size='small'
                      type='secondary'
                      icon={<Refresh size={12} />}
                      loading={syncingId === card.id}
                      onClick={() => void handleSyncCard(card)}
                    >
                      {t('ecosystem.connectors.syncNow', { defaultValue: 'Sync now' })}
                    </Button>
                    <Button size='small' type='text' onClick={() => setPairingVisible(true)}>
                      {t('ecosystem.connectors.pairDeviceQr', { defaultValue: 'Pair Device (QR)' })}
                    </Button>
                  </div>
                </div>
              </MetricCardShell>
            );
          })}
        </div>
      </section>

      {/* 1-Click Standard Sheet Templates */}
      <TemplateExportPanel onTemplateCreated={() => void refresh()} />

      <SheetMappingWizard
        visible={wizardVisible}
        onClose={() => setWizardVisible(false)}
        onSaved={() => void refresh()}
      />
      <DeviceQrPairingModal
        visible={pairingVisible}
        onClose={() => setPairingVisible(false)}
        devices={devices}
        onDevicesChanged={() => void refresh()}
      />
    </div>
  );
};
