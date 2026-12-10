/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useMemo, useState } from 'react';
import { Alert, Button, Card, Empty, Grid, Tag, Typography } from '@arco-design/web-react';
import { Attention, CheckOne, CloseOne, Refresh } from '@icon-park/react';
import { useTranslation } from 'react-i18next';

const { Row, Col } = Grid;
const { Title, Text } = Typography;

type HealthStatus = 'ok' | 'warn' | 'error';

interface HealthCheck {
  subsystem: string;
  status: HealthStatus;
  latencyMs?: number;
  message: string;
  remediation: string;
}

interface HealthReport {
  generatedAt: number;
  overall: HealthStatus;
  checks: HealthCheck[];
}

const DEMO_REPORT: HealthReport = {
  generatedAt: Date.now(),
  overall: 'ok',
  checks: [
    {
      subsystem: 'Database',
      status: 'ok',
      latencyMs: 12,
      message: 'SQLite (aionui.db) reachable and queries succeed.',
      remediation: 'None required. If queries slow, vacuum the database.',
    },
    {
      subsystem: 'Scheduler',
      status: 'ok',
      message: 'Org scheduler is registered and ready to fire jobs.',
      remediation: 'Start the org scheduler in the main process if jobs are not firing.',
    },
    {
      subsystem: 'Runs',
      status: 'warn',
      message: '1 interrupted run(s) detected from a prior crash; resumable.',
      remediation: 'Resume interrupted runs from the org run history or restart the directive.',
    },
    {
      subsystem: 'Budget',
      status: 'ok',
      message: 'No runs blocked by budget; all limits within range.',
      remediation: 'None required.',
    },
    {
      subsystem: 'MCP Servers',
      status: 'ok',
      latencyMs: 42,
      message: 'MCP servers reachable (filesystem, git, org bridge responding).',
      remediation: 'Restart any MCP server showing red; check its stdio command and env.',
    },
    {
      subsystem: 'Gateway',
      status: 'ok',
      latencyMs: 18,
      message: 'Model gateway reachable; providers authenticated.',
      remediation: 'Reconnect provider accounts in Settings if the gateway is red.',
    },
    {
      subsystem: 'Browser Automation',
      status: 'ok',
      message: 'Browser automation backend available for agent shell/web actions.',
      remediation: 'Install the browser automation backend if agent web actions fail.',
    },
  ],
};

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
      return <CheckOne theme='filled' style={{ color: 'rgb(var(--success-6))' }} />;
    case 'warn':
      return <Attention theme='filled' style={{ color: 'rgb(var(--warning-6))' }} />;
    case 'error':
      return <CloseOne theme='filled' style={{ color: 'rgb(var(--danger-6))' }} />;
    default:
      return null;
  }
}

export function OrgHealthDashboard({ report }: { report?: HealthReport }): React.ReactNode {
  const { t } = useTranslation();
  const [data, setData] = useState<HealthReport>(report ?? DEMO_REPORT);

  const overall = useMemo(() => {
    if (data.checks.some((c) => c.status === 'error')) return 'error';
    if (data.checks.some((c) => c.status === 'warn')) return 'warn';
    return 'ok';
  }, [data.checks]);

  const handleRefresh = useCallback(() => {
    setData((prev) => ({ ...prev, generatedAt: Date.now() }));
  }, []);

  return (
    <Card className='p-6 mb-4' style={{ minHeight: 420 }}>
      <Row>
        <Col span={20}>
          <Title style={{ marginBottom: 12 }}>{t('common.status', { defaultValue: 'Org Health Dashboard' })}</Title>
          <div className='flex items-center gap-3 mb-4'>
            {statusIcon(overall)}
            <Text>
              <strong>
                {overall === 'ok'
                  ? t('team.healthy', { defaultValue: 'All systems operational' })
                  : overall === 'warn'
                    ? 'Degraded'
                    : t('common.error', { defaultValue: 'Unhealthy' })}
              </strong>
            </Text>
            <Text type='secondary'>{new Date(data.generatedAt).toLocaleString()}</Text>
          </div>
        </Col>
        <Col span={4} style={{ textAlign: 'right' }}>
          <Button icon={<Refresh />} onClick={handleRefresh} style={{ marginBottom: 12 }} />
        </Col>
      </Row>

      {overall !== 'ok' && (
        <Alert
          type={overall === 'error' ? 'error' : 'warning'}
          title={
            overall === 'error' ? 'One or more subsystems are unhealthy.' : 'One or more subsystems need attention.'
          }
          showIcon
          className='mb-4'
        />
      )}

      <Row gutter={[16, 16]}>
        {data.checks.map((check) => (
          <Col key={check.subsystem} span={8}>
            <Card style={{ height: 160, display: 'flex', flexDirection: 'column' }}>
              <Row style={{ marginBottom: 8 }}>
                <Col span={16}>
                  <Text>
                    <strong>{check.subsystem}</strong>
                  </Text>
                  <Text type='secondary'>{check.latencyMs != null ? `${check.latencyMs}ms` : ''}</Text>
                </Col>
                <Col span={8} style={{ textAlign: 'right' }}>
                  {statusBadge(check.status)}
                </Col>
              </Row>
              <Text type='secondary' className='mb-2' style={{ flex: 1 }}>
                {check.message}
              </Text>
              <div style={{ marginTop: 'auto' }}>
                <Text type='secondary'>
                  <strong>{t('org.health.remediation', { defaultValue: 'Remediation' })}:</strong> {check.remediation}
                </Text>
              </div>
            </Card>
          </Col>
        ))}
      </Row>

      {data.checks.length === 0 && (
        <Empty description={t('org.health.noData', { defaultValue: 'No health data available yet.' })} />
      )}
    </Card>
  );
}

export default OrgHealthDashboard;
