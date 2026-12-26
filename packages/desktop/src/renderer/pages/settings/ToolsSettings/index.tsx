/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * ToolsSettings — standalone settings page for MCP servers and built-in tools
 * (e.g. image generation). Split out of the former combined "Capabilities" page
 * so Tools has its own top-level entry in the settings sidebar.
 */

import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { Tabs } from '@arco-design/web-react';
import ToolsModalContent from '@/renderer/components/settings/SettingsModal/contents/ToolsModalContent';
import { ConnectedAccountsHub } from '@/renderer/pages/organization/ecosystem/connectors';
import SettingsPageWrapper from '../components/SettingsPageWrapper';
import SettingsPageHeader from '../components/SettingsPageHeader';
import { BrowserAutomationSettings } from './BrowserAutomationSettings';
import { DesktopControlSettings } from './DesktopControlSettings';

const TabPane = Tabs.TabPane;
const VALID_TOOLS_TABS = new Set(['mcp', 'accounts', 'browser', 'desktop']);

const ToolsSettings: React.FC = () => {
  const { t } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState(initialTab && VALID_TOOLS_TABS.has(initialTab) ? initialTab : 'mcp');

  useEffect(() => {
    const paramTab = searchParams.get('tab');
    if (paramTab && VALID_TOOLS_TABS.has(paramTab)) {
      setActiveTab((prev) => (prev === paramTab ? prev : paramTab));
    }
  }, [searchParams]);

  const handleTabChange = (nextTab: string): void => {
    setActiveTab(nextTab);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('tab', nextTab);
    setSearchParams(nextParams, { replace: true });
  };

  return (
    <SettingsPageWrapper>
      <div className='flex flex-col gap-16px'>
        <SettingsPageHeader
          data-testid='tools-header'
          title={t('settings.tools', { defaultValue: 'Tools' })}
          description={t('settings.toolsDescription', {
            defaultValue: 'Configure MCP servers, connected accounts, browser automation, and built-in tools.',
          })}
        />
        <Tabs activeTab={activeTab} onChange={handleTabChange} type='line'>
          <TabPane key='mcp' title={t('settings.mcpServers', { defaultValue: 'MCP Servers & Tools' })}>
            <ToolsModalContent />
          </TabPane>
          <TabPane
            key='accounts'
            title={t('ecosystem.connectors.accounts.title', { defaultValue: 'Connected Accounts' })}
          >
            <div className='pt-12px'>
              <ConnectedAccountsHub />
            </div>
          </TabPane>
          <TabPane key='browser' title={t('settings.browserAutomation', { defaultValue: 'Browser Automation' })}>
            <BrowserAutomationSettings />
          </TabPane>
          <TabPane key='desktop' title={t('settings.desktopControl', { defaultValue: 'Desktop Control' })}>
            <DesktopControlSettings />
          </TabPane>
        </Tabs>
      </div>
    </SettingsPageWrapper>
  );
};

export default ToolsSettings;
