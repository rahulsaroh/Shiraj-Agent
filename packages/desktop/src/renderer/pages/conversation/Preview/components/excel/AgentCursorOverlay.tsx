/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import styles from './ExcelWorkspace.module.css';

export type AgentCursorState = {
  visible: boolean;
  x: number;
  y: number;
  label: string;
  clickSeq: number;
};

type AgentCursorOverlayProps = {
  cursor: AgentCursorState;
};

/**
 * Floating visual cursor rendered on top of the Excel grid during live agent automation.
 * Glides smoothly to cells/headers and shows click ripples + the active step label.
 */
const AgentCursorOverlay: React.FC<AgentCursorOverlayProps> = ({ cursor }) => {
  if (!cursor.visible) return null;

  return (
    <div className={styles.agentCursorLayer} aria-live='polite'>
      <div
        className={styles.agentCursor}
        style={{
          transform: `translate3d(${Math.round(cursor.x)}px, ${Math.round(cursor.y)}px, 0)`,
        }}
      >
        {cursor.clickSeq > 0 && <div key={cursor.clickSeq} className={styles.agentClickRipple} />}
        <svg width='20' height='20' viewBox='0 0 24 24' fill='none' aria-hidden='true'>
          <path
            d='M4 3L19 11.5L12.2 13.4L9.2 20L4 3Z'
            fill='rgb(var(--primary-6))'
            stroke='var(--color-white)'
            strokeWidth='1.8'
            strokeLinejoin='round'
          />
        </svg>
        {cursor.label && <div className={styles.agentCursorBadge}>{cursor.label}</div>}
      </div>
    </div>
  );
};

export default AgentCursorOverlay;
