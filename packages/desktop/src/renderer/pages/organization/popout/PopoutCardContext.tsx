/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { createContext, useContext } from 'react';

const PopoutCardContext = createContext<boolean>(false);

/**
 * Provides pop-out containment scope for both dedicated Electron pop-out windows
 * (`?popout=1`) and in-app floating pop-out overlays (`FloatingCardPopoutHost`).
 * Components inside a pop-out MUST stay strictly scoped to the pop-out and NEVER
 * hijack or overwrite the main window's active chat, split panes, or route.
 */
export const PopoutCardProvider: React.FC<{ active?: boolean; children: React.ReactNode }> = ({
  active = true,
  children,
}) => <PopoutCardContext.Provider value={active}>{children}</PopoutCardContext.Provider>;

export function useIsInsidePopoutCard(): boolean {
  return useContext(PopoutCardContext);
}
