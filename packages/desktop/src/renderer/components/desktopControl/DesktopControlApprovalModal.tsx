/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Button, Message, Modal, Space, Tag, Typography } from '@arco-design/web-react';
import { Shield } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { DesktopApprovalRequest } from '@/common/desktopControl';

const { Text, Paragraph } = Typography;

export const DesktopControlApprovalModal: React.FC = () => {
  const { t } = useTranslation();
  const [queue, setQueue] = useState<DesktopApprovalRequest[]>([]);

  useEffect(() => {
    const unsubApproval = window.electronAPI?.onDesktopControlApprovalRequested?.((req) => {
      setQueue((prev) => [...prev, req]);
    });

    const unsubResolved = window.electronAPI?.onDesktopControlApprovalResolved?.(({ id }) => {
      setQueue((prev) => prev.filter((item) => item.id !== id));
    });

    const unsubStop = window.electronAPI?.onDesktopControlEmergencyStopped?.(() => {
      setQueue([]);
      Message.warning(t('settings.desktopControlSettings.emergencyStoppedToast'));
    });

    return () => {
      unsubApproval?.();
      unsubResolved?.();
      unsubStop?.();
    };
  }, [t]);

  const active = queue[0] ?? null;

  const handleDecision = useCallback(
    async (approved: boolean, alwaysAllow = false) => {
      if (!active) return;
      setQueue((prev) => prev.slice(1));
      await window.electronAPI?.desktopControlRespondApproval?.({ id: active.id, approved, alwaysAllow });
    },
    [active]
  );

  return (
    <Modal
      visible={Boolean(active)}
      title={
        <Space>
          <Shield theme='outline' size='18' />
          <span>{t('settings.desktopControlSettings.approvalModalTitle')}</span>
        </Space>
      }
      onCancel={() => void handleDecision(false)}
      maskClosable={false}
      footer={
        <div className='flex items-center justify-end gap-8px'>
          <Button onClick={() => void handleDecision(false)}>
            {t('settings.desktopControlSettings.approvalDeny')}
          </Button>
          <Button onClick={() => void handleDecision(true, true)}>{t('codex.permissions.allow_always')}</Button>
          <Button type='primary' onClick={() => void handleDecision(true)}>
            {t('settings.desktopControlSettings.approvalAllow')}
          </Button>
        </div>
      }
    >
      {active && (
        <div className='flex flex-col gap-12px'>
          <div className='flex items-center gap-8px'>
            <Tag color='orange'>{active.tool}</Tag>
            <Text bold>{active.summary}</Text>
          </div>
          <Paragraph className='mb-0 text-t-secondary text-12px break-all'>{active.details}</Paragraph>
        </div>
      )}
    </Modal>
  );
};
