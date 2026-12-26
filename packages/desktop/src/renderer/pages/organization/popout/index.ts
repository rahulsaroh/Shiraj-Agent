/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export {
  buildLifeWidgetCardKey,
  extractLifeWidgetIdFromCardKey,
  parsePopoutQuery,
  resolvePopoutCardDescriptor,
  type OrgPopoutCardDescriptor,
  type ParsedPopoutQuery,
} from './popoutCardCatalog';
export {
  initNativeOrgCardWindowBridge,
  isNativeOrgCardWindowSupported,
  openOrgCardPopout,
  performOrgCardWindowAction,
  resetOrgCardPopoutStoreForTest,
  setPopoutDockNavigateHandler,
  updateFloatingWindowBounds,
  useOrgCardPopoutWindow,
  useOrgCardPopoutWindows,
  type ManagedPopoutWindow,
  type PopoutWindowSource,
} from './useOrgCardPopoutStore';
export { PopoutCardWindowChrome, type PopoutCardWindowChromeProps } from './PopoutCardWindowChrome';
export { FloatingCardPopoutHost } from './FloatingCardPopoutHost';
export { MinimizedPopoutDock } from './MinimizedPopoutDock';
export { PopoutCardProvider, useIsInsidePopoutCard } from './PopoutCardContext';
