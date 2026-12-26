/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Collapse,
  Empty,
  Input,
  Message,
  Skeleton,
  Space,
  Switch,
  Tag,
  Tooltip,
} from '@arco-design/web-react';
import { Caution, CheckOne, CloseOne, Mail, MessageOne, PauseOne, Refresh, Send, Shield, Undo } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { TriageApprovalQueueItem, TriageChannel } from '@/common/triage';
import { useTriageApprovalQueue } from './useTriageApprovalQueue';

export type TriageApprovalQueuePanelProps = {
  /** Compact presentation when embedded inside the Life Card widget. */
  compact?: boolean;
  /** Approval source channel tag written to audit log. */
  approvedChannel?: 'desktop_ui' | 'life_card';
};

function getChannelTagColor(channel: TriageChannel): string {
  if (channel === 'mail') return 'arcoblue';
  if (channel === 'whatsapp') return 'green';
  if (channel === 'instagram') return 'magenta';
  return 'blue';
}

function formatWindowRemaining(replyWindowExpiresAt: number | null): string | null {
  if (replyWindowExpiresAt === null) return null;
  const remainingMs = replyWindowExpiresAt - Date.now();
  if (remainingMs <= 0) return 'expired';
  const hrs = Math.floor(remainingMs / 3_600_000);
  const mins = Math.max(1, Math.floor((remainingMs % 3_600_000) / 60_000));
  return hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
}

export const TriageApprovalQueuePanel: React.FC<TriageApprovalQueuePanelProps> = ({
  compact = false,
  approvedChannel = compact ? 'life_card' : 'desktop_ui',
}) => {
  const { t } = useTranslation();
  // Guard Message.useMessage() for lightweight unit tests that mock Arco Message without useMessage
  const useMessageResult = typeof Message.useMessage === 'function' ? Message.useMessage() : null;
  const messageApi = useMessageResult?.[0] ?? Message;
  const messageContextHolder = useMessageResult?.[1] ?? null;
  const {
    items,
    killSwitches,
    loading,
    busyId,
    error,
    refresh,
    approveItem,
    editAndApproveItem,
    rejectItem,
    cancelInGrace,
    toggleAutoReplyPause,
  } = useTriageApprovalQueue({ limit: compact ? 10 : 50 });

  const [draftEdits, setDraftEdits] = useState<Record<string, string>>({});

  const pendingCount = useMemo(() => items.filter((item) => item.outbox.status === 'pending_approval').length, [items]);

  const handleApproveOrEditSend = async (item: TriageApprovalQueueItem): Promise<void> => {
    const originalBody = item.outbox.approvedBody ?? item.outbox.draftBody;
    const edited = draftEdits[item.outbox.id];
    const hasEdits = edited !== undefined && edited.trim() !== originalBody.trim();

    const res = hasEdits
      ? await editAndApproveItem(item.outbox.id, edited, approvedChannel)
      : await approveItem(item.outbox.id, item.outbox.previewBindingHash, approvedChannel);

    if (res.success) {
      setDraftEdits((prev) => {
        const next = { ...prev };
        delete next[item.outbox.id];
        return next;
      });
      messageApi.success?.(
        hasEdits
          ? t('triage.toastEditedAndSent', { defaultValue: 'Edited reply re-hashed, approved, and queued for send.' })
          : t('triage.toastApproved', { defaultValue: 'Reply approved and dispatched.' })
      );
    } else {
      messageApi.error?.(
        t('triage.toastActionFailed', {
          reason: res.error,
          defaultValue: `Action failed: ${res.error}`,
        })
      );
    }
  };

  const handleReject = async (item: TriageApprovalQueueItem): Promise<void> => {
    const res = await rejectItem(item.outbox.id, 'Rejected from approval queue');
    if (res.success) {
      messageApi.info?.(t('triage.toastRejected', { defaultValue: 'Draft reply rejected.' }));
    } else {
      messageApi.error?.(
        t('triage.toastActionFailed', {
          reason: res.error,
          defaultValue: `Action failed: ${res.error}`,
        })
      );
    }
  };

  const handleUndoInGrace = async (item: TriageApprovalQueueItem): Promise<void> => {
    const res = await cancelInGrace(item.outbox.id);
    if (res.success) {
      messageApi.success?.(
        t('triage.toastCancelledInGrace', { defaultValue: 'Auto-reply cancelled during undo grace.' })
      );
    } else {
      messageApi.warning?.(
        t('triage.toastActionFailed', {
          reason: res.error,
          defaultValue: `Could not undo: ${res.error}`,
        })
      );
    }
  };

  const handleToggleAutoReply = async (checked: boolean): Promise<void> => {
    const res = await toggleAutoReplyPause(checked);
    if (res.success) {
      messageApi.info?.(
        checked
          ? t('triage.toastAutoReplyPaused', {
              defaultValue: 'Auto-replies paused. Queued auto-replies cancelled; digest stays active.',
            })
          : t('triage.toastAutoReplyResumed', { defaultValue: 'Auto-reply switch resumed.' })
      );
    }
  };

  return (
    <div
      className='flex flex-col gap-10px w-full min-w-0'
      data-testid={compact ? 'triage-approval-queue-compact' : 'triage-approval-queue-panel'}
    >
      {messageContextHolder}

      {/* Header & Unified L1/L2 Kill-Switch Bar */}
      <div className='flex items-center justify-between flex-wrap gap-8px px-10px py-8px rounded-8px bg-2 border border-b-light'>
        <div className='flex items-center gap-8px flex-wrap min-w-0'>
          <Shield size={15} className='text-primary shrink-0' />
          <span className='text-13px font-semibold text-t-primary'>
            {t('triage.queueTitle', { defaultValue: 'Reply Approval Queue' })}
          </span>
          {pendingCount > 0 && (
            <Tag size='small' color='orangered' data-testid='triage-pending-count-tag'>
              {t('triage.pendingBadge', { count: pendingCount, defaultValue: `${pendingCount} pending` })}
            </Tag>
          )}
          {killSwitches.globalPauseAll && (
            <Tag size='small' color='red' icon={<PauseOne size={11} />} data-testid='triage-l1-paused-tag'>
              {t('triage.globalPauseActive', { defaultValue: 'Global Pause Active' })}
            </Tag>
          )}
        </div>

        <div className='flex items-center gap-10px shrink-0'>
          <Tooltip
            content={t('triage.autoReplyKillSwitchHint', {
              defaultValue: 'Immediately cancels queued auto-replies while keeping read-only daily digest running.',
            })}
          >
            <div className='flex items-center gap-6px'>
              <span className='text-12px text-t-secondary'>
                {t('triage.pauseAutoRepliesLabel', { defaultValue: 'Pause Auto-Replies' })}
              </span>
              <Switch
                size='small'
                checked={killSwitches.triageAutoReplyPaused}
                loading={busyId === '__kill_switch__'}
                onChange={(val) => void handleToggleAutoReply(val)}
                aria-label={t('triage.pauseAutoRepliesLabel', { defaultValue: 'Pause Auto-Replies' })}
                data-testid='triage-l2-kill-switch'
              />
            </div>
          </Tooltip>

          <Button
            size='mini'
            type='text'
            icon={<Refresh size={13} />}
            aria-label={t('triage.refreshQueue', { defaultValue: 'Refresh queue' })}
            onClick={() => void refresh()}
            data-testid='triage-refresh-btn'
          />
        </div>
      </div>

      {error && <Alert type='warning' content={error} />}

      {loading ? (
        <Skeleton text={{ rows: 2 }} animation />
      ) : items.length === 0 ? (
        <div className='py-12px px-10px rounded-8px bg-2 border border-b-light' data-testid='triage-queue-empty'>
          <Empty
            description={t('triage.queueEmpty', {
              defaultValue: 'No pending reply drafts. All outbound replies default to human approval.',
            })}
          />
        </div>
      ) : (
        <div className='flex flex-col gap-10px'>
          {items.map((item) => {
            const { outbox, event, account } = item;
            const currentText = draftEdits[outbox.id] ?? outbox.approvedBody ?? outbox.draftBody;
            const isEdited =
              draftEdits[outbox.id] !== undefined &&
              draftEdits[outbox.id].trim() !== (outbox.approvedBody ?? outbox.draftBody).trim();
            const windowLabel = formatWindowRemaining(event?.replyWindowExpiresAt ?? null);
            const passedChecks = outbox.guardrailChecks.filter((c) => c.passed).length;
            const totalChecks = outbox.guardrailChecks.length;
            const isItemBusy = busyId === outbox.id;
            const isQueuedAuto = outbox.status === 'queued_auto';
            const isUnknown = outbox.status === 'unknown';
            const isFailed = outbox.status === 'failed_permanent' || outbox.status === 'retry_wait';
            const canApprove = outbox.status === 'pending_approval' || outbox.status === 'draft';

            return (
              <Card
                key={outbox.id}
                bordered
                size='small'
                className='rounded-8px bg-1 border-b-light'
                data-testid={`triage-outbox-card-${outbox.id}`}
              >
                <div className='flex flex-col gap-8px'>
                  {/* Top metadata line */}
                  <div className='flex items-center justify-between flex-wrap gap-6px'>
                    <div className='flex items-center gap-6px flex-wrap min-w-0'>
                      <Tag size='small' color={getChannelTagColor(outbox.channel)}>
                        {outbox.channel === 'mail' ? (
                          <Mail size={11} className='mr-3px' />
                        ) : (
                          <MessageOne size={11} className='mr-3px' />
                        )}
                        {account?.displayName || outbox.accountId}
                      </Tag>
                      <span className='text-12px font-semibold text-t-primary truncate'>
                        {t('triage.toRecipient', {
                          recipient: event?.senderName || outbox.recipientId,
                          defaultValue: `To: ${event?.senderName || outbox.recipientId}`,
                        })}
                      </span>
                      {outbox.sendChannel === 'browser_automation' && (
                        <Tag size='small' color='orange'>
                          {t('triage.browserChannelTag', { defaultValue: 'Social Browser' })}
                        </Tag>
                      )}
                      {isQueuedAuto && (
                        <Tag size='small' color='cyan' data-testid={`triage-grace-tag-${outbox.id}`}>
                          {t('triage.queuedAutoGraceTag', { defaultValue: 'Auto-Reply (Undo Grace)' })}
                        </Tag>
                      )}
                      {isUnknown && (
                        <Tag size='small' color='red' icon={<Caution size={11} />}>
                          {t('triage.unknownStatusTag', { defaultValue: 'Status Unknown' })}
                        </Tag>
                      )}
                      {windowLabel && (
                        <Tag size='small' color={windowLabel === 'expired' ? 'red' : 'gold'}>
                          {windowLabel === 'expired'
                            ? t('triage.windowExpiredTag', { defaultValue: '24h Window Expired' })
                            : t('triage.windowRemainingTag', {
                                remaining: windowLabel,
                                defaultValue: `Window: ${windowLabel}`,
                              })}
                        </Tag>
                      )}
                    </div>

                    {isEdited && (
                      <Tag size='small' color='purple'>
                        {t('triage.editedRehashBadge', { defaultValue: 'Edited · Re-hash on Send' })}
                      </Tag>
                    )}
                  </div>

                  {/* Inbound context preview */}
                  {event && (
                    <div className='px-8px py-6px rounded-6px bg-2 border border-b-light text-12px text-t-secondary'>
                      {event.subject && <div className='font-medium text-t-primary mb-2px'>{event.subject}</div>}
                      <div className='break-words'>{event.bodySnippet}</div>
                    </div>
                  )}

                  {/* Unknown-outcome warning banner (NEVER blind-retry) */}
                  {isUnknown && (
                    <Alert
                      type='error'
                      content={t('triage.unknownOutcomeWarning', {
                        defaultValue:
                          'Delivery could not be confirmed due to a timeout or restart. Verify in the native app before resending.',
                      })}
                    />
                  )}

                  {isFailed && outbox.lastError && <Alert type='warning' content={outbox.lastError} />}

                  {/* Editable reply textarea */}
                  <Input.TextArea
                    value={currentText}
                    disabled={!canApprove || isItemBusy}
                    autoSize={{ minRows: 2, maxRows: compact ? 4 : 6 }}
                    onChange={(val) =>
                      setDraftEdits((prev) => ({
                        ...prev,
                        [outbox.id]: val,
                      }))
                    }
                    aria-label={t('triage.draftEditorAria', { defaultValue: 'Reply draft editor' })}
                    data-testid={`triage-draft-input-${outbox.id}`}
                  />

                  {/* Guardrail Checks */}
                  {totalChecks > 0 && (
                    <Collapse bordered={false} className='bg-transparent'>
                      <Collapse.Item
                        name='guardrails'
                        header={
                          <span className='text-11px text-t-secondary'>
                            {t('triage.guardrailSummary', {
                              passed: passedChecks,
                              total: totalChecks,
                              defaultValue: `Guardrail Checks: ${passedChecks}/${totalChecks} passed`,
                            })}
                          </span>
                        }
                      >
                        <div className='flex flex-col gap-4px'>
                          {outbox.guardrailChecks.map((chk) => (
                            <div key={chk.name} className='flex items-start gap-6px text-11px'>
                              <Tag size='small' color={chk.passed ? 'green' : 'orangered'}>
                                {chk.passed ? 'PASS' : 'HOLD'}
                              </Tag>
                              <span className='text-t-secondary'>
                                <strong className='text-t-primary'>{chk.name}:</strong> {chk.detail}
                              </span>
                            </div>
                          ))}
                        </div>
                      </Collapse.Item>
                    </Collapse>
                  )}

                  {/* Action Buttons */}
                  <div className='flex items-center justify-end gap-8px flex-wrap'>
                    {isQueuedAuto && (
                      <Button
                        size='small'
                        type='primary'
                        status='warning'
                        icon={<Undo size={13} />}
                        loading={isItemBusy}
                        onClick={() => void handleUndoInGrace(item)}
                        data-testid={`triage-undo-grace-btn-${outbox.id}`}
                      >
                        {t('triage.undoAutoReply', { defaultValue: 'Undo Auto-Reply' })}
                      </Button>
                    )}

                    {canApprove && (
                      <Space size='small'>
                        <Button
                          size='small'
                          type='outline'
                          status='danger'
                          icon={<CloseOne size={13} />}
                          disabled={isItemBusy}
                          onClick={() => void handleReject(item)}
                          data-testid={`triage-reject-btn-${outbox.id}`}
                        >
                          {t('triage.rejectAction', { defaultValue: 'Reject' })}
                        </Button>
                        <Button
                          size='small'
                          type='primary'
                          status='success'
                          icon={isEdited ? <Send size={13} /> : <CheckOne size={13} />}
                          loading={isItemBusy}
                          disabled={killSwitches.globalPauseAll || !currentText.trim() || windowLabel === 'expired'}
                          onClick={() => void handleApproveOrEditSend(item)}
                          data-testid={`triage-approve-btn-${outbox.id}`}
                        >
                          {isEdited
                            ? t('triage.saveEditAndSend', { defaultValue: 'Save Edit & Send' })
                            : t('triage.approveAndSend', { defaultValue: 'Approve & Send' })}
                        </Button>
                      </Space>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
};
