/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Alert, Button, Drawer, Modal, Space, Tag } from '@arco-design/web-react';
import { CheckOne, CloseOne, Shield } from '@icon-park/react';
import { useTranslation } from 'react-i18next';

export type GuardrailCheckItemView = {
  name: string;
  passed: boolean;
  detail: string;
};

export type ApprovalQueueItemView = {
  id: string;
  kind: 'publish_record' | 'freelance_proposal' | 'dead_letter_job';
  title: string;
  platform: string;
  projectId: string | null;
  previewBindingHash: string | null;
  waitingSinceMs: number;
  guardrailsPassed: number;
  guardrailsTotal: number;
  guardrailChecks: GuardrailCheckItemView[];
};

export type ApprovalGuardrailDrawerProps = {
  visible: boolean;
  item: ApprovalQueueItemView | null;
  onClose: () => void;
  onApprove: (item: ApprovalQueueItemView) => Promise<void> | void;
  onRetryJob?: (item: ApprovalQueueItemView) => Promise<void> | void;
  onReject: (item: ApprovalQueueItemView) => Promise<void> | void;
};

function formatWaitDuration(waitingSinceMs: number): string {
  const diffMin = Math.max(1, Math.round((Date.now() - waitingSinceMs) / 60000));
  if (diffMin < 60) return `${diffMin}m waiting`;
  const hrs = Math.floor(diffMin / 60);
  const rem = diffMin % 60;
  return rem > 0 ? `${hrs}h ${rem}m waiting` : `${hrs}h waiting`;
}

export const ApprovalGuardrailDrawer: React.FC<ApprovalGuardrailDrawerProps> = ({
  visible,
  item,
  onClose,
  onApprove,
  onRetryJob,
  onReject,
}) => {
  const { t } = useTranslation();
  const [confirmVisible, setConfirmVisible] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const isDeadLetterJob = item?.kind === 'dead_letter_job';
  const isHighStakesPublish = item?.kind === 'publish_record';
  const allGuardrailsPassed = Boolean(item && item.guardrailsPassed === item.guardrailsTotal);
  const canApprove = Boolean(item && !isDeadLetterJob && allGuardrailsPassed);

  const runApprove = async (): Promise<void> => {
    if (!item || !canApprove) return;
    setSubmitting(true);
    try {
      await onApprove(item);
      setConfirmVisible(false);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const runRetry = async (): Promise<void> => {
    if (!item) return;
    setSubmitting(true);
    try {
      if (onRetryJob) {
        await onRetryJob(item);
      }
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const handlePrimaryApproveClick = (): void => {
    if (!canApprove) return;
    if (isHighStakesPublish) {
      setConfirmVisible(true);
    } else {
      void runApprove();
    }
  };

  return (
    <>
      <Drawer
        width={440}
        visible={visible}
        title={
          <span className='inline-flex items-center gap-2 text-t-primary'>
            <Shield size={16} />
            {t('ecosystem.briefing.guardrailDrawerTitle', { defaultValue: 'Guardrail Review & Approval' })}
          </span>
        }
        onCancel={onClose}
        footer={
          item ? (
            <div className='flex items-center justify-between w-full'>
              <Button
                status='danger'
                type='secondary'
                disabled={submitting}
                onClick={() => {
                  void onReject(item);
                  onClose();
                }}
              >
                {t('ecosystem.briefing.rejectAction', { defaultValue: 'Hold / Reject' })}
              </Button>
              <Space>
                <Button onClick={onClose} disabled={submitting}>
                  {t('common.cancel', { defaultValue: 'Cancel' })}
                </Button>
                {isDeadLetterJob ? (
                  <Button type='primary' loading={submitting} onClick={() => void runRetry()}>
                    {t('ecosystem.briefing.retryJobAction', { defaultValue: 'Retry Job' })}
                  </Button>
                ) : (
                  <Button
                    type='primary'
                    loading={submitting}
                    disabled={!canApprove}
                    onClick={handlePrimaryApproveClick}
                  >
                    {isHighStakesPublish
                      ? t('ecosystem.briefing.reviewAndConfirmPublish', { defaultValue: 'Confirm Public Publish' })
                      : t('ecosystem.briefing.approveAction', { defaultValue: 'Approve' })}
                  </Button>
                )}
              </Space>
            </div>
          ) : null
        }
      >
        {item && (
          <div className='flex flex-col gap-4'>
            <div className='p-3 rounded-lg bg-2 border border-b-light flex flex-col gap-1.5'>
              <div className='flex items-center justify-between gap-2'>
                <Tag color='arcoblue' size='small'>
                  {item.platform}
                </Tag>
                <span className='text-xs text-t-tertiary'>{formatWaitDuration(item.waitingSinceMs)}</span>
              </div>
              <div className='text-sm font-semibold text-t-primary'>{item.title}</div>
              {item.previewBindingHash && (
                <div className='text-[11px] font-mono text-t-secondary break-all'>
                  {t('ecosystem.briefing.previewHashLabel', { defaultValue: 'Preview binding hash:' })}{' '}
                  {item.previewBindingHash}
                </div>
              )}
            </div>

            <div className='flex flex-col gap-2'>
              <div className='flex items-center justify-between'>
                <span className='text-xs font-semibold text-t-primary'>
                  {t('ecosystem.briefing.guardrailChecksHeading', { defaultValue: 'Guardrail Checks' })}
                </span>
                <Tag size='small' color={allGuardrailsPassed ? 'green' : 'orangered'}>
                  {item.guardrailsPassed}/{item.guardrailsTotal}{' '}
                  {t('ecosystem.briefing.passedLabel', { defaultValue: 'passed' })}
                </Tag>
              </div>

              {item.guardrailChecks.map((check) => (
                <div key={check.name} className='flex items-start gap-2.5 p-2.5 rounded-md bg-1 border border-b-light'>
                  <span className={check.passed ? 'text-success mt-0.5' : 'text-danger mt-0.5'}>
                    {check.passed ? <CheckOne size={15} /> : <CloseOne size={15} />}
                  </span>
                  <div className='min-w-0'>
                    <div className='text-xs font-medium text-t-primary'>{check.name}</div>
                    <div className='text-[11px] text-t-secondary'>{check.detail}</div>
                  </div>
                </div>
              ))}
            </div>

            {(isDeadLetterJob || !allGuardrailsPassed) && (
              <Alert
                type='error'
                content={t('ecosystem.briefing.deadLetterBlockedNote', {
                  defaultValue:
                    'Approval is disabled while a guardrail check is failing or the job is in dead-letter state. Resolve the underlying issue and retry the job instead.',
                })}
              />
            )}

            {item.kind === 'freelance_proposal' && (
              <Alert
                type='info'
                content={t('ecosystem.briefing.freelanceGreenZoneNote', {
                  defaultValue:
                    'Green-Zone policy: Approving marks this proposal ready to copy and submit manually on the marketplace.',
                })}
              />
            )}

            {isHighStakesPublish && (
              <Alert
                type='warning'
                content={t('ecosystem.briefing.publishTwoStepNote', {
                  defaultValue:
                    'Public social & YouTube publishes require a 2-step confirmation until channel autonomy is graduated after verification.',
                })}
              />
            )}
          </div>
        )}
      </Drawer>

      <Modal
        visible={confirmVisible}
        title={t('ecosystem.briefing.confirmPublishTitle', {
          defaultValue: 'Final confirmation before public publish',
        })}
        okText={t('ecosystem.briefing.confirmPublishOk', { defaultValue: 'Publish Now' })}
        cancelText={t('common.cancel', { defaultValue: 'Cancel' })}
        confirmLoading={submitting}
        onOk={() => {
          void runApprove();
        }}
        onCancel={() => setConfirmVisible(false)}
      >
        <div className='text-xs text-t-secondary flex flex-col gap-2'>
          <p>
            {t('ecosystem.briefing.confirmPublishBody', {
              defaultValue: 'This will publish the reviewed draft externally using its verified preview binding hash.',
            })}
          </p>
          {item && (
            <div className='p-2 rounded bg-2 font-mono text-[11px] text-t-primary break-all'>
              {item.platform} · {item.previewBindingHash ?? item.id}
            </div>
          )}
        </div>
      </Modal>
    </>
  );
};
