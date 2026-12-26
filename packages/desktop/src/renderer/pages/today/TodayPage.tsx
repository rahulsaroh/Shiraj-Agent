/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo } from 'react';
import { Button, Message, Space, Typography } from '@arco-design/web-react';
import { CheckOne, Left, Send, SunOne } from '@icon-park/react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { deliverDigest, generateMorningDigest, useLatestDigest } from '@/common/digest';
import { MorningBriefingView } from '@renderer/pages/organization/ecosystem/briefing';
import { OrgCardShell } from '@renderer/pages/organization/rightSidebar/DockedOrgChat';

const { Title } = Typography;

export const TodayPage: React.FC = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { digest } = useLatestDigest();

  const currentDigest = useMemo(() => digest ?? generateMorningDigest(), [digest]);

  const handleDeliverToChannels = async (): Promise<void> => {
    const res = await deliverDigest(currentDigest);
    if (res.deliveredChannels.length > 0) {
      Message.success(t('today.delivered', { channels: res.deliveredChannels.join(', ') }));
    } else {
      Message.info(
        t('today.noChannelsDelivered', {
          defaultValue: 'No external digest channels are configured yet (configure Telegram in Settings).',
        })
      );
    }
  };

  return (
    <OrgCardShell cardId='today' cardTitle={t('today.shortTitle', { defaultValue: 'Digest' })} routePath='/today'>
      <div
        className='w-full h-full min-h-0 overflow-y-auto box-border p-16px md:p-24px flex flex-col gap-16px'
        data-testid='today-page'
      >
        {/* Unified Header */}
        <div className='flex flex-wrap items-center justify-between gap-12px'>
          <div className='flex items-center gap-12px'>
            <Button icon={<Left size={16} />} size='small' onClick={() => navigate(-1)} />
            <div className='flex items-center gap-8px'>
              <SunOne size={22} className='text-primary' />
              <Title heading={4} style={{ margin: 0 }}>
                {t('today.title', {
                  dateString: currentDigest.dateString,
                  defaultValue: `Today — ${currentDigest.dateString}`,
                })}
              </Title>
            </div>
          </div>

          <Space>
            <Button size='small' type='secondary' icon={<CheckOne size={14} />} onClick={() => navigate('/approvals')}>
              {t('today.approvalsInbox', { defaultValue: 'Approvals Inbox' })}
            </Button>
            <Button
              size='small'
              type='primary'
              icon={<Send size={14} />}
              onClick={() => void handleDeliverToChannels()}
            >
              {t('today.deliverChannels', { defaultValue: 'Send to Channels' })}
            </Button>
          </Space>
        </div>

        {/* Unified SQLite Morning Briefing (shared with OrgHomeView 2027 OS Hub) */}
        <MorningBriefingView
          onAskJarvis={(prompt) => {
            void navigate(`/jarvis?prompt=${encodeURIComponent(prompt)}`);
          }}
        />
      </div>
    </OrgCardShell>
  );
};

export default TodayPage;
