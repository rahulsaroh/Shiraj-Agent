/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Button, Tooltip } from '@arco-design/web-react';
import { Robot, Workbench } from '@icon-park/react';
import classNames from 'classnames';
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { DirectReportEntry, DirectReportRoster } from '../utils/directReports';
import { resolveDirectReportStatus } from '../utils/directReports';
import { ORG_THEME_PALETTE } from '../utils/orgTheme';
import { useOrgStore } from '../store/useOrgStore';
import styles from './teamChat/TeamChat.module.css';

export interface OrgDirectReportRosterProps {
  roster: DirectReportRoster;
  /** Node ids (departments/teams) whose chat is already open in a pane. */
  openNodeIds: string[];
  /** Opens (or focuses) the report's chat as an additional side-by-side pane. */
  onOpenReport: (entry: DirectReportEntry) => void;
}

/**
 * Workplace-style direct-report roster shown for Root CEO and department-head
 * chats: the head's direct reports appear as selectable teammates and open
 * beside the head, leaving the original chat available. Displaying the roster
 * never starts an agent session; a session only begins when the user sends a
 * message from the opened pane.
 */
const OrgDirectReportRoster: React.FC<OrgDirectReportRosterProps> = ({ roster, openNodeIds, onOpenReport }) => {
  const { t } = useTranslation();
  const { nodeStatuses = {} } = useOrgStore();
  if (roster.entries.length === 0) return null;
  const isCeoRoster = roster.kind === 'department_heads';
  const label = isCeoRoster
    ? t('team.organization.departmentHeads', { defaultValue: 'Department heads' })
    : t('team.organization.teamHeads', { defaultValue: 'Team heads' });
  return (
    <nav className={styles.navigation} aria-label={label}>
      <span className='shrink-0 text-xs text-t-tertiary px-2px'>{label}</span>
      <div className={styles.tabs}>
        {roster.entries.map((entry) => {
          const palette = ORG_THEME_PALETTE[resolveDirectReportStatus(entry, nodeStatuses)];
          const isOpen = openNodeIds.includes(entry.nodeId);
          return (
            <div key={entry.nodeId} className={classNames(styles.member, isOpen && styles.selected)}>
              <Button
                type='text'
                className={styles.memberSelect}
                aria-pressed={isOpen}
                aria-label={`${entry.agent.name} — ${entry.nodeName}`}
                onClick={() => onOpenReport(entry)}
              >
                <span className={styles.avatar} aria-hidden='true'>
                  {isCeoRoster ? <Robot size={15} /> : <Workbench size={15} />}
                </span>
                <span className={styles.memberText}>
                  <span className={styles.memberName} title={entry.agent.name}>
                    {entry.agent.name}
                  </span>
                  <span className={styles.memberRole} title={entry.nodeName}>
                    {entry.nodeName}
                  </span>
                </span>
                <Tooltip content={palette.label}>
                  <span
                    className={classNames('size-6px rounded-full shrink-0', { 'animate-pulse': palette.pulse })}
                    style={{ background: palette.accentColor }}
                  />
                </Tooltip>
              </Button>
            </div>
          );
        })}
      </div>
    </nav>
  );
};

export default OrgDirectReportRoster;
