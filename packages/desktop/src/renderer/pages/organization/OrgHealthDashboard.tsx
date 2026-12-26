/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Card, Empty, Spin, Tag, Typography } from '@arco-design/web-react';
import { Attention, CheckOne, CloseOne, Refresh } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { ecosystem as ecosystemIpc } from '@/common/adapter/ipcBridge';
import { OrgCardShell } from './rightSidebar/DockedOrgChat';

const { Title, Text } = Typography;

export type HealthStatus = 'ok' | 'warn' | 'error';

export type HealthCheck = {
  subsystem: string;
  status: HealthStatus;
  latencyMs?: number;
  message: string;
  remediation: string;
};

export type HealthReport = {
  generatedAt: number;
  overall: HealthStatus;
  checks: HealthCheck[];
};

type LiveSubsystemPayload = {
  checkedAt?: number;
  overallStatus?: 'healthy' | 'degraded' | 'paused';
  sqlite?: { ok: boolean; latencyMs: number; error: string | null };
  jobQueue?: {
    pausedAll: boolean;
    pauseReason: string | null;
    queued: number;
    running: number;
    retryWait: number;
    deadLetter: number;
    completed: number;
    failed: number;
  };
  budget?: {
    overnightSpendUsd: number;
    nightlyCapUsd: number;
    remainingUsd: number;
    utilizationPct: number;
    hardStopped: boolean;
  };
  connectors?: {
    total: number;
    healthy: number;
    openCircuits: number;
    authRequired: number;
  };
  tailscale?: {
    installed: boolean;
    running: boolean;
    serveActive: boolean;
    httpsBaseUrl: string | null;
    mobilePwaUrl: string | null;
  };
};

function mapLiveReport(raw: LiveSubsystemPayload): HealthReport {
  const checks: HealthCheck[] = [];

  if (raw.sqlite) {
    checks.push({
      subsystem: 'SQLite Database',
      status: raw.sqlite.ok ? 'ok' : 'error',
      latencyMs: raw.sqlite.latencyMs,
      message: raw.sqlite.ok
        ? `SQLite (aionui.db) healthy (${raw.sqlite.latencyMs}ms query latency).`
        : `SQLite check failed: ${raw.sqlite.error ?? 'Unknown error'}`,
      remediation: raw.sqlite.ok ? 'None required.' : 'Verify aionui.db permissions and restart AionUi.',
    });
  }

  if (raw.jobQueue) {
    const jq = raw.jobQueue;
    const status: HealthStatus = jq.deadLetter > 0 || jq.failed > 0 ? 'error' : jq.pausedAll ? 'warn' : 'ok';
    checks.push({
      subsystem: 'Overnight Job Queue',
      status,
      message: jq.pausedAll
        ? `Global Pause All active (${jq.queued} queued, ${jq.deadLetter} dead-letter).`
        : `${jq.queued} queued · ${jq.running} running · ${jq.completed} completed · ${jq.deadLetter} dead-letter.`,
      remediation: jq.pausedAll
        ? 'Resume automations from Briefing or Automation when ready.'
        : jq.deadLetter > 0
          ? 'Inspect failed overnight jobs in Automation and retry.'
          : 'None required.',
    });
  }

  if (raw.budget) {
    const b = raw.budget;
    const status: HealthStatus = b.hardStopped ? 'error' : b.utilizationPct >= 80 ? 'warn' : 'ok';
    checks.push({
      subsystem: 'Budget Guard (SQLite)',
      status,
      message: `Overnight spend $${b.overnightSpendUsd.toFixed(2)} of $${b.nightlyCapUsd.toFixed(2)} cap (${b.utilizationPct}% used).`,
      remediation: b.hardStopped
        ? 'Raise nightly cap or wait for next cycle before dispatching autonomous runs.'
        : 'None required.',
    });
  }

  if (raw.connectors) {
    const c = raw.connectors;
    const status: HealthStatus = c.openCircuits > 0 ? 'error' : c.authRequired > 0 ? 'warn' : 'ok';
    checks.push({
      subsystem: 'Connector Runtime',
      status,
      message: `${c.healthy}/${c.total} connectors healthy · ${c.openCircuits} open circuits · ${c.authRequired} auth required.`,
      remediation:
        c.authRequired > 0
          ? 'Re-authenticate expired OAuth tokens in Connected Apps.'
          : c.openCircuits > 0
            ? 'Check connector logs and retry once cooldown expires.'
            : 'None required.',
    });
  }

  if (raw.tailscale) {
    const ts = raw.tailscale;
    const status: HealthStatus = ts.serveActive ? 'ok' : ts.running ? 'warn' : 'warn';
    checks.push({
      subsystem: 'Tailscale HTTPS & Mobile PWA',
      status,
      message: ts.serveActive
        ? `HTTPS Serve active at ${ts.mobilePwaUrl ?? ts.httpsBaseUrl ?? 'Tailscale origin'}.`
        : ts.running
          ? 'Tailscale running; HTTPS Serve for Mobile PWA (/m) not enabled yet.'
          : 'Tailscale offline or not installed; local LAN mode only.',
      remediation: ts.serveActive
        ? 'None required.'
        : 'Enable Tailscale Serve in Connected Apps for HTTPS Mobile PWA and phone Jarvis mic.',
    });
  }

  const overall: HealthStatus = checks.some((c) => c.status === 'error')
    ? 'error'
    : checks.some((c) => c.status === 'warn')
      ? 'warn'
      : 'ok';

  return {
    generatedAt: raw.checkedAt ?? Date.now(),
    overall,
    checks,
  };
}

function statusBadge(status: HealthStatus): React.ReactNode {
  switch (status) {
    case 'ok':
      return <Tag color='green'>OK</Tag>;
    case 'warn':
      return <Tag color='orange'>Warning</Tag>;
    case 'error':
      return <Tag color='red'>Error</Tag>;
    default:
      return <Tag>Unknown</Tag>;
  }
}

function statusIcon(status: HealthStatus): React.ReactNode {
  switch (status) {
    case 'ok':
      return <CheckOne theme='filled' className='text-success' />;
    case 'warn':
      return <Attention theme='filled' className='text-warning' />;
    case 'error':
      return <CloseOne theme='filled' className='text-danger' />;
    default:
      return null;
  }
}

export function OrgHealthDashboard({
  report,
  embedded = false,
}: {
  report?: HealthReport;
  embedded?: boolean;
}): React.ReactNode {
  const { t } = useTranslation();
  const [data, setData] = useState<HealthReport | null>(report ?? null);
  const [loading, setLoading] = useState<boolean>(!report);
  const [error, setError] = useState<string | null>(null);

  const loadLiveHealth = useCallback(async () => {
    if (report) {
      setData(report);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await ecosystemIpc.getLiveSubsystemHealth();
      if (res.success) {
        setData(mapLiveReport(res.data as LiveSubsystemPayload));
        setError(null);
      } else {
        setError('error' in res ? res.error : 'Failed to query live subsystem health.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [report]);

  useEffect(() => {
    void loadLiveHealth();
  }, [loadLiveHealth]);

  const overall = useMemo<HealthStatus>(() => {
    if (!data) return error ? 'error' : 'ok';
    if (data.checks.some((c) => c.status === 'error')) return 'error';
    if (data.checks.some((c) => c.status === 'warn')) return 'warn';
    return 'ok';
  }, [data, error]);

  const content = (
    <div
      className={
        embedded
          ? 'w-full min-h-0 box-border bg-1'
          : 'w-full h-full min-h-0 overflow-y-auto box-border p-16px md:p-24px bg-1'
      }
    >
      <Card className='w-full bg-1 border-b-light' style={{ minHeight: embedded ? 220 : 420 }}>
        <div className='flex flex-wrap items-start justify-between gap-12px mb-16px'>
          <div className='min-w-0 flex-1'>
            <Title style={{ marginBottom: 12 }}>
              {t('ecosystem.health.dashboardTitle', { defaultValue: 'Org Health Dashboard' })}
            </Title>
            <div className='flex flex-wrap items-center gap-3'>
              {statusIcon(overall)}
              <Text>
                <strong>
                  {overall === 'ok'
                    ? t('team.healthy', { defaultValue: 'All systems operational' })
                    : overall === 'warn'
                      ? t('ecosystem.health.degraded', { defaultValue: 'Degraded' })
                      : t('common.error', { defaultValue: 'Unhealthy' })}
                </strong>
              </Text>
              {data && <Text type='secondary'>{new Date(data.generatedAt).toLocaleString()}</Text>}
            </div>
          </div>
          <Button
            icon={<Refresh />}
            loading={loading}
            aria-label={t('common.refresh', { defaultValue: 'Refresh' })}
            onClick={() => void loadLiveHealth()}
          />
        </div>

        {error && <Alert type='error' title={error} showIcon className='mb-4' />}

        {!error && overall !== 'ok' && data && (
          <Alert
            type={overall === 'error' ? 'error' : 'warning'}
            title={
              overall === 'error'
                ? t('ecosystem.health.unhealthyBanner', { defaultValue: 'One or more subsystems are unhealthy.' })
                : t('ecosystem.health.attentionBanner', { defaultValue: 'One or more subsystems need attention.' })
            }
            showIcon
            className='mb-4'
          />
        )}

        {loading && !data ? (
          <div className='flex items-center justify-center py-12'>
            <Spin />
          </div>
        ) : data && data.checks.length > 0 ? (
          <div
            className='grid gap-16px w-full'
            style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(300px, 100%), 1fr))' }}
          >
            {data.checks.map((check) => (
              <Card
                key={check.subsystem}
                className='bg-2 border-b-light h-full'
                bodyStyle={{ height: '100%', display: 'flex', flexDirection: 'column', gap: 8 }}
                style={{ minHeight: 160 }}
              >
                <div className='flex items-start justify-between gap-8px'>
                  <div className='min-w-0'>
                    <Text>
                      <strong>{check.subsystem}</strong>
                    </Text>{' '}
                    <Text type='secondary'>{check.latencyMs != null ? `${check.latencyMs}ms` : ''}</Text>
                  </div>
                  <div className='shrink-0'>{statusBadge(check.status)}</div>
                </div>
                <Text type='secondary' className='flex-1'>
                  {check.message}
                </Text>
                <div className='mt-auto'>
                  <Text type='secondary'>
                    <strong>{t('org.health.remediation', { defaultValue: 'Remediation' })}:</strong> {check.remediation}
                  </Text>
                </div>
              </Card>
            ))}
          </div>
        ) : (
          <Empty description={t('org.health.noData', { defaultValue: 'No live health telemetry available yet.' })} />
        )}
      </Card>
    </div>
  );

  if (embedded) return content;

  return (
    <OrgCardShell
      cardId='health'
      cardTitle={t('ecosystem.health.dashboardTitle', { defaultValue: 'Org Health Dashboard' })}
      routePath='/org-health'
    >
      {content}
    </OrgCardShell>
  );
}

export default OrgHealthDashboard;
