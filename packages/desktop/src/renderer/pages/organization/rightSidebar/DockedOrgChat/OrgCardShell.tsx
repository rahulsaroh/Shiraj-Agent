/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Button, Drawer } from '@arco-design/web-react';
import { MessageOne } from '@icon-park/react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type { ActiveOrgCardContext, OrgCardScreenId } from '@/common/lifeos/cardCommandProtocol';
import { setActiveOrgCardContext, useDockedOrgChatStore } from '../../ecosystem/store';
import { DockedOrgChatPanel } from './DockedOrgChatPanel';
import styles from './DockedOrgChat.module.css';

export type OrgCardShellProps = {
  cardId: OrgCardScreenId;
  cardTitle: string;
  routePath: string;
  contextExtras?: Omit<ActiveOrgCardContext, 'cardId' | 'cardTitle' | 'routePath'>;
  children: React.ReactNode;
};

const NARROW_BREAKPOINT_PX = 1024;

/**
 * Universal shell wrapping Life and every Organization card screen with a persistent,
 * left/right dockable 1:1 chat panel that stays aware of the currently open card.
 */
export const OrgCardShell: React.FC<OrgCardShellProps> = ({
  cardId,
  cardTitle,
  routePath,
  contextExtras,
  children,
}) => {
  const { t } = useTranslation();
  const { prefs, setCollapsed } = useDockedOrgChatStore();
  const [isNarrow, setIsNarrow] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < NARROW_BREAKPOINT_PX : false
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setIsNarrow(window.innerWidth < NARROW_BREAKPOINT_PX);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    setActiveOrgCardContext({
      cardId,
      cardTitle,
      routePath,
      ...contextExtras,
    });
    return () => {
      setActiveOrgCardContext(null);
    };
  }, [cardId, cardTitle, routePath, contextExtras]);

  const renderDockedPane = !isNarrow;

  return (
    <div
      className={classNames(styles.shell, prefs.side === 'left' && styles.shellDockLeft)}
      data-testid={`org-card-shell-${cardId}`}
    >
      <div className={styles.mainCanvas} data-testid='org-card-main-canvas'>
        {children}

        {isNarrow && prefs.collapsed && (
          <Button
            type='primary'
            shape='round'
            size='small'
            icon={<MessageOne size={14} />}
            data-testid='docked-chat-narrow-open-btn'
            className='!fixed bottom-16px end-16px z-30 shadow-md'
            onClick={() => setCollapsed(false)}
          >
            {t('org.dockedChat.openChatShort', { defaultValue: 'Chat' })}
          </Button>
        )}
      </div>

      {/* Rendered in a single stable slot; CSS flex-direction flips left/right without unmounting active chat streams */}
      {renderDockedPane && <DockedOrgChatPanel />}

      {isNarrow && (
        <Drawer
          visible={!prefs.collapsed}
          placement={prefs.side}
          width='min(380px, 92vw)'
          title={null}
          headerStyle={{ display: 'none' }}
          footer={null}
          bodyStyle={{ padding: 0, height: '100%', display: 'flex', flexDirection: 'column' }}
          onCancel={() => setCollapsed(true)}
        >
          <DockedOrgChatPanel inDrawer onCloseDrawer={() => setCollapsed(true)} />
        </Drawer>
      )}
    </div>
  );
};
