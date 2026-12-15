/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Switch } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import AgentModalContent from '@/renderer/components/settings/SettingsModal/contents/AgentModalContent';
import { useOrgStore } from '@/renderer/pages/organization/store/useOrgStore';
import SettingsPageWrapper from '../components/SettingsPageWrapper';

const AgentSettings: React.FC = () => {
  const { t } = useTranslation();
  const { autoApprovePermissions, setAutoApprovePermissions } = useOrgStore();
  const yoloEnabled = autoApprovePermissions === 'yolo' || autoApprovePermissions === 'all';

  return (
    <SettingsPageWrapper>
      <div className='flex items-center justify-between gap-16px px-16px py-12px'>
        <span>
          {t('team.organization.autoApproveModeYolo')} · {t('team.organization.autoApprovePermissionsTitle')}
        </span>
        <Switch
          aria-label={t('team.organization.autoApproveModeYolo')}
          checked={yoloEnabled}
          onChange={(enabled) => setAutoApprovePermissions(enabled ? 'yolo' : 'off')}
        />
      </div>
      <AgentModalContent />
    </SettingsPageWrapper>
  );
};

export default AgentSettings;
