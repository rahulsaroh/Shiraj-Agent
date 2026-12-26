/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Alert, Button, Drawer, Input, Message, Space, Tabs, Tag } from '@arco-design/web-react';
import { History, Message as MessageIcon, Remind, Send } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { triage as triageIpc } from '@/common/adapter/ipcBridge';
import type {
  CapturedSocialNotification,
  SocialAccount,
  SocialApprovedSendResult,
  SocialBrowserIpcResult,
  SocialDraftPrefillResult,
  SocialTriageAuditEntry,
} from '@/common/socialBrowser';

export type SafeDraftPrefillDrawerProps = {
  visible: boolean;
  activeAccount: SocialAccount | null;
  recentEvents: CapturedSocialNotification[];
  auditLog: SocialTriageAuditEntry[];
  onClose: () => void;
  onPrefillDraft: (params: {
    accountId: string;
    targetUrl?: string;
    draftText: string;
  }) => Promise<SocialBrowserIpcResult<SocialDraftPrefillResult>>;
  onExecuteApprovedSend: (params: {
    accountId: string;
    approvalId: string;
    outboxId?: string;
    intendedRecipient: string;
    targetUrl?: string;
    text: string;
  }) => Promise<SocialBrowserIpcResult<SocialApprovedSendResult>>;
};

export const SafeDraftPrefillDrawer: React.FC<SafeDraftPrefillDrawerProps> = ({
  visible,
  activeAccount,
  recentEvents,
  auditLog,
  onClose,
  onPrefillDraft,
  onExecuteApprovedSend,
}) => {
  const { t } = useTranslation();
  const [messageApi, messageContextHolder] = Message.useMessage();
  const [targetUrl, setTargetUrl] = useState<string>('');
  const [intendedRecipient, setIntendedRecipient] = useState<string>('');
  const [draftText, setDraftText] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);

  const canApprovedSend = Boolean(
    activeAccount &&
    activeAccount.banRiskConsent.accepted &&
    activeAccount.sendMode !== 'prefill_only' &&
    !activeAccount.sendKillSwitch
  );

  const handlePrefill = async (): Promise<void> => {
    if (!activeAccount || !draftText.trim()) return;
    setBusy(true);
    try {
      const res = await onPrefillDraft({
        accountId: activeAccount.id,
        targetUrl: targetUrl.trim() || undefined,
        draftText: draftText.trim(),
      });
      if (res.ok && res.data?.prefilled) {
        messageApi.success?.(
          t('socialBrowser.prefillSuccess', {
            defaultValue: 'Draft placed in composer. Review and press Send inside the chat.',
          })
        );
      } else {
        messageApi.warning?.(
          t('socialBrowser.prefillFailed', {
            reason: res.data?.reason || res.error || 'unknown',
            defaultValue: `Could not prefill draft: ${res.data?.reason || res.error || 'unknown'}`,
          })
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleApprovedSend = async (): Promise<void> => {
    if (!activeAccount || !draftText.trim() || !intendedRecipient.trim()) return;
    setBusy(true);
    try {
      // Request a server-issued approval record in the unified triage_reply_outbox
      // (never fabricate approvalId client-side).
      const issued = await triageIpc.createBrowserApproval({
        accountId: activeAccount.id,
        provider: activeAccount.provider,
        intendedRecipient: intendedRecipient.trim(),
        text: draftText.trim(),
        approvedChannel: 'desktop_ui',
      });
      if (!issued.success) {
        messageApi.error?.(
          t('socialBrowser.approvedSendAborted', {
            reason: issued.error || 'approval_record_required',
            defaultValue: `Send aborted/blocked: ${issued.error || 'approval_record_required'}`,
          })
        );
        return;
      }

      const res = await onExecuteApprovedSend({
        accountId: activeAccount.id,
        approvalId: issued.data.approvalId,
        outboxId: issued.data.outboxId,
        intendedRecipient: intendedRecipient.trim(),
        targetUrl: targetUrl.trim() || undefined,
        text: draftText.trim(),
      });
      if (res.ok && res.data?.ok) {
        messageApi.success?.(
          t('socialBrowser.approvedSendSuccess', {
            recipient: res.data.matchedRecipientTitle || intendedRecipient.trim(),
            defaultValue: `Verified recipient (${res.data.matchedRecipientTitle || intendedRecipient.trim()}) and sent reply.`,
          })
        );
        setDraftText('');
      } else {
        messageApi.error?.(
          t('socialBrowser.approvedSendAborted', {
            reason: res.data?.reason || res.error || 'blocked',
            defaultValue: `Send aborted/blocked: ${res.data?.reason || res.error || 'blocked'}`,
          })
        );
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {messageContextHolder}
      <Drawer
        width={440}
        visible={visible}
        title={t('socialBrowser.drawerTitle', { defaultValue: 'Captured Feed, Replies & Audit Log' })}
        onCancel={onClose}
        footer={null}
        unmountOnExit
      >
        <Tabs defaultActiveTab='replies'>
          <Tabs.TabPane
            key='replies'
            title={
              <span className='inline-flex items-center gap-4px'>
                <Send size={13} />
                {t('socialBrowser.tabReplies', { defaultValue: 'Draft & Send' })}
              </span>
            }
          >
            <div className='flex flex-col gap-12px pt-8px'>
              <Alert
                type='info'
                content={t('socialBrowser.safeModeBanner', {
                  defaultValue:
                    "Safe Mode Default: 'Prefill Draft' only places text in the composer so you press Send manually.",
                })}
              />

              <div className='flex flex-col gap-4px'>
                <span className='text-12px text-t-secondary'>
                  {t('socialBrowser.targetUrlLabel', {
                    defaultValue: 'Conversation URL (optional, same platform HTTPS)',
                  })}
                </span>
                <Input
                  value={targetUrl}
                  onChange={setTargetUrl}
                  placeholder={t('socialBrowser.targetUrlPlaceholder', {
                    defaultValue: 'Leave blank to use current open chat',
                  })}
                />
              </div>

              <div className='flex flex-col gap-4px'>
                <span className='text-12px text-t-secondary'>
                  {t('socialBrowser.intendedRecipientLabel', {
                    defaultValue: 'Intended Recipient (required for Approved Send verification)',
                  })}
                </span>
                <Input
                  value={intendedRecipient}
                  onChange={setIntendedRecipient}
                  placeholder={t('socialBrowser.intendedRecipientPlaceholder', {
                    defaultValue: 'Exact chat title shown in header',
                  })}
                  data-testid='social-intended-recipient-input'
                />
              </div>

              <div className='flex flex-col gap-4px'>
                <span className='text-12px text-t-secondary'>
                  {t('socialBrowser.draftTextLabel', { defaultValue: 'Draft Reply Text' })}
                </span>
                <Input.TextArea
                  value={draftText}
                  onChange={setDraftText}
                  autoSize={{ minRows: 3, maxRows: 6 }}
                  placeholder={t('socialBrowser.draftTextPlaceholder', {
                    defaultValue: 'Write or paste an approved reply draft...',
                  })}
                  data-testid='social-draft-textarea'
                />
              </div>

              <Space direction='vertical' className='w-full'>
                <Button
                  long
                  type='primary'
                  loading={busy}
                  disabled={!activeAccount || !draftText.trim()}
                  icon={<MessageIcon size={14} />}
                  onClick={() => void handlePrefill()}
                  data-testid='social-prefill-draft-btn'
                >
                  {t('socialBrowser.prefillDraftAction', { defaultValue: 'Open Chat & Prefill Draft' })}
                </Button>

                {canApprovedSend && (
                  <Button
                    long
                    type='secondary'
                    status='warning'
                    loading={busy}
                    disabled={!activeAccount || !draftText.trim() || !intendedRecipient.trim()}
                    icon={<Send size={14} />}
                    onClick={() => void handleApprovedSend()}
                    data-testid='social-approved-send-btn'
                  >
                    {t('socialBrowser.approvedSendAction', { defaultValue: 'Verify Recipient & Send' })}
                  </Button>
                )}
              </Space>
            </div>
          </Tabs.TabPane>

          <Tabs.TabPane
            key='notifications'
            title={
              <span className='inline-flex items-center gap-4px'>
                <Remind size={13} />
                {t('socialBrowser.tabNotifications', {
                  count: recentEvents.length,
                  defaultValue: `Notifications (${recentEvents.length})`,
                })}
              </span>
            }
          >
            <div className='flex flex-col gap-8px pt-8px'>
              {recentEvents.length === 0 ? (
                <div className='text-12px text-t-secondary p-12px bg-fill-1 rounded-6px'>
                  {t('socialBrowser.noNotifications', {
                    defaultValue: 'No captured notifications yet. Enable site notifications inside a logged-in tab.',
                  })}
                </div>
              ) : (
                recentEvents.map((ev) => (
                  <div key={ev.id} className='p-10px rounded-6px border border-b-light bg-1 flex flex-col gap-4px'>
                    <div className='flex items-center justify-between gap-6px'>
                      <Tag size='small' color='arcoblue'>
                        {ev.provider}
                      </Tag>
                      <span className='text-11px text-t-tertiary'>{new Date(ev.timestamp).toLocaleTimeString()}</span>
                    </div>
                    <div className='text-12px font-600 text-t-primary'>{ev.title}</div>
                    {ev.body && <div className='text-12px text-t-secondary break-words'>{ev.body}</div>}
                  </div>
                ))
              )}
            </div>
          </Tabs.TabPane>

          <Tabs.TabPane
            key='audit'
            title={
              <span className='inline-flex items-center gap-4px'>
                <History size={13} />
                {t('socialBrowser.tabAudit', {
                  count: auditLog.length,
                  defaultValue: `Audit Log (${auditLog.length})`,
                })}
              </span>
            }
          >
            <div className='flex flex-col gap-8px pt-8px'>
              {auditLog.length === 0 ? (
                <div className='text-12px text-t-secondary p-12px bg-fill-1 rounded-6px'>
                  {t('socialBrowser.noAuditLogs', { defaultValue: 'No triage send audit entries yet.' })}
                </div>
              ) : (
                auditLog.map((entry) => (
                  <div key={entry.id} className='p-10px rounded-6px border border-b-light bg-1 flex flex-col gap-4px'>
                    <div className='flex items-center justify-between gap-6px'>
                      <Tag
                        size='small'
                        color={
                          entry.eventType === 'send_succeeded'
                            ? 'green'
                            : entry.eventType === 'circuit_opened' || entry.eventType === 'send_failed'
                              ? 'red'
                              : 'arcoblue'
                        }
                      >
                        {entry.eventType}
                      </Tag>
                      <span className='text-11px text-t-tertiary'>
                        {new Date(entry.timestamp).toLocaleTimeString()}
                      </span>
                    </div>
                    <div className='text-12px text-t-primary'>
                      {entry.actor}
                      {entry.decision ? ` · ${entry.decision}` : ''}
                    </div>
                    {entry.reason && <div className='text-11px text-t-secondary'>{entry.reason}</div>}
                  </div>
                ))
              )}
            </div>
          </Tabs.TabPane>
        </Tabs>
      </Drawer>
    </>
  );
};
