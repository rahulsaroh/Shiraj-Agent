/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Alert, Button, Card, Input, Modal, Tag } from '@arco-design/web-react';
import { Copy, Shield } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { setCompanionToken } from './offlineQueue';

export type MobileApprovalItem = {
  id: string;
  kind: 'publish_record' | 'freelance_proposal' | 'dead_letter_job';
  title: string;
  platform: string;
  previewBindingHash: string | null;
  proposalText?: string;
  guardrailsPassed?: number;
  guardrailsTotal?: number;
};

export type MobileOrgTabProps = {
  approvals: MobileApprovalItem[];
  kpis: {
    channelsCount: number;
    appsCount: number;
    activeDealsCount: number;
    dailySpendUsd: number;
  };
  onApprovePublish?: (item: MobileApprovalItem) => Promise<void> | void;
  onRetryJob?: (item: MobileApprovalItem) => Promise<void> | void;
  onPaired?: (token: string) => void;
};

export const MobileOrgTab: React.FC<MobileOrgTabProps> = ({
  approvals,
  kpis,
  onApprovePublish,
  onRetryJob,
  onPaired,
}) => {
  const { t } = useTranslation();
  const [confirmItem, setConfirmItem] = useState<MobileApprovalItem | null>(null);
  const [pairCode, setPairCode] = useState('');
  const [pairStatus, setPairStatus] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopyProposal = async (item: MobileApprovalItem): Promise<void> => {
    const text = item.proposalText ?? item.title;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      }
    } catch {
      // Clipboard may be unavailable in test environments
    }
    setCopiedId(item.id);
  };

  const handlePair = async (): Promise<void> => {
    const code = pairCode.trim().toUpperCase();
    if (!code) return;
    try {
      const res = await fetch('/api/org-remote/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      if (!res.ok) {
        setPairStatus(`Pairing failed (HTTP ${res.status})`);
        return;
      }
      const data = (await res.json()) as { token?: string };
      if (data.token) {
        setCompanionToken(data.token);
        onPaired?.(data.token);
        setPairCode('');
        setPairStatus('Device paired with scoped companion token.');
      }
    } catch {
      setPairStatus('PC server unreachable. Connect via Tailscale HTTPS or LAN.');
    }
  };

  return (
    <div className='flex flex-col gap-3'>
      {/* Side-Hustle Mini KPIs */}
      <div className='grid grid-cols-2 gap-2'>
        <Card bordered className='rounded-xl bg-1 border-b-light' bodyStyle={{ padding: '10px 12px' }}>
          <div className='text-[11px] text-t-tertiary'>YT / IG Channels</div>
          <div className='text-base font-bold text-t-primary'>{kpis.channelsCount}</div>
        </Card>
        <Card bordered className='rounded-xl bg-1 border-b-light' bodyStyle={{ padding: '10px 12px' }}>
          <div className='text-[11px] text-t-tertiary'>Apps & Web</div>
          <div className='text-base font-bold text-t-primary'>{kpis.appsCount}</div>
        </Card>
        <Card bordered className='rounded-xl bg-1 border-b-light' bodyStyle={{ padding: '10px 12px' }}>
          <div className='text-[11px] text-t-tertiary'>Freelance Deals</div>
          <div className='text-base font-bold text-t-primary'>{kpis.activeDealsCount}</div>
        </Card>
        <Card bordered className='rounded-xl bg-1 border-b-light' bodyStyle={{ padding: '10px 12px' }}>
          <div className='text-[11px] text-t-tertiary'>Today AI Spend</div>
          <div className='text-base font-bold text-t-primary'>${kpis.dailySpendUsd.toFixed(2)}</div>
        </Card>
      </div>

      {/* Waiting for You Approvals (Guardrail-Safe — Never 1-Tap Publish) */}
      <Card bordered className='rounded-xl bg-1 border-b-light' bodyStyle={{ padding: '14px' }}>
        <div className='text-sm font-semibold text-t-primary inline-flex items-center gap-1.5 mb-2.5'>
          <Shield size={15} />
          {t('ecosystem.mobile.approvalsTitle', { defaultValue: 'Waiting for you' })}
        </div>

        {approvals.length === 0 ? (
          <div className='text-xs text-t-tertiary'>
            {t('ecosystem.mobile.noApprovals', { defaultValue: 'No pending approvals.' })}
          </div>
        ) : (
          <div className='flex flex-col gap-2'>
            {approvals.map((item) => (
              <div key={item.id} className='p-2.5 rounded-lg bg-2 border border-b-light flex flex-col gap-2'>
                <div className='flex items-center justify-between gap-2'>
                  <span className='text-xs font-semibold text-t-primary truncate'>{item.title}</span>
                  <Tag size='small' color='arcoblue'>
                    {item.platform}
                  </Tag>
                </div>
                <div className='flex items-center justify-end gap-2'>
                  {item.kind === 'dead_letter_job' ? (
                    <Button size='mini' type='primary' status='warning' onClick={() => void onRetryJob?.(item)}>
                      {t('ecosystem.briefing.retryJobAction', { defaultValue: 'Retry Job' })}
                    </Button>
                  ) : item.kind === 'freelance_proposal' ? (
                    <Button
                      size='mini'
                      type='primary'
                      icon={<Copy size={13} />}
                      onClick={() => void handleCopyProposal(item)}
                    >
                      {copiedId === item.id ? 'Copied Proposal' : 'Copy Proposal'}
                    </Button>
                  ) : (
                    <Button
                      size='mini'
                      type='primary'
                      disabled={
                        typeof item.guardrailsTotal === 'number' &&
                        typeof item.guardrailsPassed === 'number' &&
                        item.guardrailsPassed < item.guardrailsTotal
                      }
                      onClick={() => setConfirmItem(item)}
                    >
                      {t('ecosystem.mobile.reviewBeforePublish', { defaultValue: 'Review & Confirm' })}
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Companion Device Pairing Code Entry */}
      <Card bordered className='rounded-xl bg-1 border-b-light' bodyStyle={{ padding: '14px' }}>
        <div className='text-xs font-semibold text-t-primary mb-2'>
          {t('ecosystem.mobile.pairPcTitle', { defaultValue: 'Pair with AionUi PC' })}
        </div>
        <div className='flex gap-2'>
          <Input value={pairCode} onChange={setPairCode} placeholder='XXXX-XXXX pairing code' />
          <Button type='primary' onClick={() => void handlePair()}>
            {t('ecosystem.mobile.pairBtn', { defaultValue: 'Pair' })}
          </Button>
        </div>
        {pairStatus && <div className='text-[11px] text-t-secondary mt-2'>{pairStatus}</div>}
      </Card>

      {/* Guardrail-Safe 2-Step Confirmation Modal */}
      <Modal
        visible={Boolean(confirmItem)}
        title={t('ecosystem.mobile.guardrailConfirmTitle', { defaultValue: 'Guardrail Confirmation Required' })}
        okText={t('ecosystem.mobile.confirmPublish', { defaultValue: 'Confirm Public Publish' })}
        cancelText={t('common.cancel', { defaultValue: 'Cancel' })}
        onOk={async () => {
          if (confirmItem) {
            await onApprovePublish?.(confirmItem);
            setConfirmItem(null);
          }
        }}
        onCancel={() => setConfirmItem(null)}
      >
        <Alert
          type='warning'
          content={t('ecosystem.mobile.noOneTapPublish', {
            defaultValue: 'Public publishes always require explicit 2-step confirmation with preview hash verification.',
          })}
        />
        {confirmItem && (
          <div className='mt-2 text-xs font-mono text-t-secondary break-all'>
            {confirmItem.platform} · {confirmItem.previewBindingHash ?? confirmItem.id}
          </div>
        )}
      </Modal>
    </div>
  );
};
