/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useLayoutEffect, useRef, useState } from 'react';
import { resolveToolbarLayoutMode, type SendBoxToolbarLayoutMode } from './toolbarLayout';

/**
 * Observes the SendBox toolbar container's inline size and returns the
 * hysteresis-stabilized adaptive layout mode.
 */
export function useToolbarLayout(enabled: boolean): {
  containerRef: React.RefObject<HTMLDivElement | null>;
  mode: SendBoxToolbarLayoutMode;
} {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [mode, setMode] = useState<SendBoxToolbarLayoutMode>('wide');
  const initializedRef = useRef(false);

  useLayoutEffect(() => {
    if (!enabled) {
      initializedRef.current = false;
      return;
    }

    const element = containerRef.current;
    if (!element) {
      return;
    }

    const applyWidth = (width: number) => {
      if (!Number.isFinite(width) || width <= 0) {
        return;
      }
      const hasInitialized = initializedRef.current;
      initializedRef.current = true;
      setMode((prev) => {
        const next = resolveToolbarLayoutMode(width, hasInitialized ? prev : undefined);
        return next === prev ? prev : next;
      });
    };

    const rectWidth = element.getBoundingClientRect?.().width ?? 0;
    if (rectWidth > 0) {
      applyWidth(rectWidth);
    }

    if (typeof ResizeObserver === 'undefined') {
      return;
    }

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) {
        return;
      }
      applyWidth(entry.contentRect.width);
    });

    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [enabled]);

  return { containerRef, mode };
}
